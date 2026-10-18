// nexus/native/fast_linker.cpp — v2.1.0 (distill-loop hardening)
// Perbaikan dari versi 2.0:
//   BUG-3  Linker menulis link_di DALAM target link/inline-code, sehingga target
//          "NEXUS_AGENT.MD" ikut ter-link jadi [NEXUS_AGENT](..)/NEXUS_AGENT.MD)
//          → kurung tertutup, path tersisa, DAN menumpuk tiap distill (copy-file
//          di berbagai rak jadi punya isi berbeda). v2.0 hanya melindungi teks
//          link (sebelum '[' / sesudah ']'), tidak melindungi bagian "(...)".
//          → Sekarang posisi token diuji terhadap range terlindungi: URL link,
//            teks link, inline code `x`, blok kode ``` ```, dan blok Related.
//
// Perbaikan dari versi 1.0:
//   BUG-1  Crash (abort/code 53): recursive_directory_iterator melempar
//          filesystem_error (path terlalu dalam / access denied) tanpa try/catch.
//          → Sekarang pakai error_code overload: entry bermasalah dilewati, tidak mati.
//   BUG-2  Ekstensi dicek case-sensitive == ".md" → semua file .MD (mayoritas
//          HUB) TIDAK PERNAH diproses native ("Processed: 0 nodes").
//          → Case-insensitive.
//   PERF-1 find_if O(n) di dalam loop node×keyword → O(n³). 3557 nodes = timeout.
//          → map keyword→node + regex di-precompile sekali (O(n²) murni).
//   PERF-3 std::regex (libstdc++) 0,25s/file → 900s untuk 3556 file = TIMEOUT.
//          → Inner loop diganti token-position map satu-pass, tanpa regex sama
//          sekali; rel-path di-cache per target. Orde lebih cepat.
//   INCR-2 Save cache tiap 250 file — proses yang kena timeout/bunuh tetap
//          menyimpan progres inkremental.
//   INCR-3 Mode --sync-cache: refresh mtime semua node ke cache TANPA me-link.
//          Dipanggil Distiller di akhir pipeline supaya step post-link
//          (repair, related-blocks) tidak membuat run berikutnya mengulang.
//   INCR-1 Incremental linking: cache mtime sendiri (link_cache_native.json).
//          File yang belum berubah sejak link terakhir DILEWATI, jadi distill
//          berulang tidak mengulang pekerjaan yang sama.
//   SCOPE-1 Skip folder non-HUB (raw, archived, short_term, cache, datasets,
//          normalized, semantic, references, operational/indexes, Obsidian Vault)
//          dan artefak generated — konsisten dengan scope JS linker.

#include <iostream>
#include <vector>
#include <string>
#include <filesystem>
#include <fstream>
#include <regex>
#include <map>
#include <unordered_map>
#include <unordered_set>
#include <algorithm>
#include <chrono>

namespace fs = std::filesystem;

struct KnowledgeNode {
    fs::path absPath;
    std::string relPath;   // forward-slash, relatif terhadap knowledgePath
    std::string keyword;   // lowercased, tanpa NEXUS_ dan ekstensi
};

static std::string escape_regex(const std::string& str) {
    std::string result;
    for (char c : str) {
        if (std::string(".^$|()*+?{}[]\\").find(c) != std::string::npos) result += "\\";
        result += c;
    }
    return result;
}

static std::string to_forward(std::string s) {
    std::replace(s.begin(), s.end(), '\\', '/');
    return s;
}

static std::string lower(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(),
                   [](unsigned char c) { return (char)std::tolower(c); });
    return s;
}

static bool hasExtensionMd(const std::string& filename) {
    return filename.size() > 3 && lower(filename.substr(filename.size() - 3)) == ".md";
}

static bool inSkippedScope(const std::string& rel) {
    static const char* skipDirs[] = {
        "short_term/", "cache/", "raw/", "archived/", "datasets/",
        "normalized/", "semantic/", "references/", "operational/indexes/",
        "Obsidian Vault/", "obsidian/",
    };
    for (const char* d : skipDirs)
        if (rel.find(d) != std::string::npos) return true;
    static const char* skipFiles[] = {
        "INDEX.md", "NEXUS_HUB_INDEX.md", "NEXUS_NEURAL_MAP.md", "INDEX_NEURAL_MAP.md",
    };
    size_t slash = rel.find_last_of('/');
    std::string base = (slash == std::string::npos) ? rel : rel.substr(slash + 1);
    for (const char* f : skipFiles)
        if (lower(base) == lower(f)) return true;
    return false;
}

static long long mtimeMs(const fs::path& p) {
    std::error_code ec;
    auto t = fs::last_write_time(p, ec);
    if (ec) return 0; // sentinel 0 — nilai FILETIME asli bisa negatif
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               t.time_since_epoch()).count();
}

// Parse flat JSON {"rel/path.md": 1234567890, ...} — toleran, tanpa lib JSON.
static std::map<std::string, long long> loadCache(const fs::path& cacheFile) {
    std::map<std::string, long long> cache;
    std::ifstream in(cacheFile);
    if (!in) return cache;
    std::string content((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    std::regex entryRe("\"([^\"]+)\"\\s*:\\s*(-?\\d+)"); // mtime FILETIME bisa negatif
    auto begin = std::sregex_iterator(content.begin(), content.end(), entryRe);
    auto end = std::sregex_iterator();
    for (auto it = begin; it != end; ++it) {
        cache[(*it)[1].str()] = std::stoll((*it)[2].str());
    }
    return cache;
}

static void saveCache(const fs::path& cacheFile, const std::map<std::string, long long>& cache) {
    std::error_code ec;
    fs::create_directories(cacheFile.parent_path(), ec);
    std::ofstream out(cacheFile);
    if (!out) return;
    out << "{\n";
    bool first = true;
    for (const auto& kv : cache) {
        if (!first) out << ",\n";
        first = false;
        out << "  \"" << kv.first << "\": " << kv.second;
    }
    out << "\n}\n";
}

static std::string get_relative_path(const fs::path& from, const fs::path& to) {
    std::error_code ec;
    fs::path rel = fs::relative(to.parent_path(), from.parent_path(), ec);
    if (ec) return "";
    return to_forward((rel / to.filename()).string());
}

// BUG-3 — Kumpulkan range teks yang TIDAK BOLEH disentuh linker:
//   * URL link  ](...)          : sumber korupsi "target ikut ter-link"
//   * teks link [..]            : sudah jadi label, jangan disarang link
//   * inline code `..`          : nama API/path di dalam code harus utuh
//   * blok Related              : artefak generated, sudah berisi link
struct Range { size_t a, b; };

static void collectFenceRanges(const std::string& s, std::vector<Range>& out) {
    size_t pos = 0;
    while (pos < s.size()) {
        size_t nl = s.find('\n', pos);
        if (nl == std::string::npos) nl = s.size();
        size_t st = pos;
        while (st < nl && isspace((unsigned char)s[st])) st++;
        if (st + 2 < nl && s[st] == '`' && s[st + 1] == '`' && s[st + 2] == '`') {
            size_t close = s.find("```", st + 3);
            size_t end = (close == std::string::npos) ? s.size() : close + 3;
            out.push_back({st, end});
            pos = end;
            continue;
        }
        pos = nl + 1;
    }
}

static std::vector<Range> collectProtected(const std::string& s) {
    std::vector<Range> v;
    size_t pos = 0;
    auto overlap = [&](size_t a, size_t b) {
        for (const auto& r : v)
            if (a < r.b && b > r.a) return true;
        return false;
    };
    while (pos < s.size()) {
        if (s[pos] == '`') {
            size_t a = pos;
            size_t close = s.find('`', pos + 1);
            size_t end = (close == std::string::npos) ? s.size() : close + 1;
            if (!overlap(a, end)) v.push_back({a, end});
            pos = end;
            continue;
        }
        if (s[pos] == '<' && s.compare(pos, 24, "<!-- NEXUS_RELATED_START") == 0) {
            size_t e = s.find("NEXUS_RELATED_END", pos);
            size_t end = (e == std::string::npos) ? s.size() : s.find("-->", e + 17);
            end = (end == std::string::npos) ? s.size() : end + 3;
            if (!overlap(pos, end)) v.push_back({pos, end});
            pos = end;
            continue;
        }
        if (s[pos] == ']') {
            // URL yang diawali ']' TANPA '[' pendamping (jarang; mis. sisa teks
            // rusak). Link normal sudah dikonsumsi utuh oleh cabang '[' di bawah.
            size_t j = pos + 1;
            while (j < s.size() && (s[j] == '^' || s[j] == ' ')) j++;  // image ![alt](..)
            if (j < s.size() && s[j] == '(') {
                size_t close = s.find(')', j + 1);
                size_t end = (close == std::string::npos) ? s.size() : close + 1;
                if (!overlap(pos, end)) v.push_back({pos, end});
                pos = end;
                continue;
            }
        }
        if (s[pos] == '[') {
            // Konsumsi link markdown UTUH: [text](url) supaya kata di DALAM url
            // (mis. "./database/NEXUS_DATABASE.md") ikut terlindungi. Dulu cuma
            // sampai ']' lalu mendarat di '(' → bagian (url) bocor & ter-link.
            size_t close = s.find(']', pos + 1);
            size_t end = (close == std::string::npos) ? pos + 1 : close + 1;
            if (close != std::string::npos && close + 1 < s.size() && s[close + 1] == '(') {
                size_t paren = s.find(')', close + 2);
                end = (paren == std::string::npos) ? s.size() : paren + 1;
            }
            if (!overlap(pos, end)) v.push_back({pos, end});
            pos = end;
            continue;
        }
        pos++;
    }
    collectFenceRanges(s, v);
    return v;
}

int main(int argc, char* argv[]) {
    if (argc < 2) {
        std::cerr << "Usage: fast_linker <knowledge_path>" << std::endl;
        return 1;
    }
    fs::path knowledgePath = fs::weakly_canonical(fs::path(argv[1]));
    if (knowledgePath.empty() || !fs::exists(knowledgePath)) {
        std::cerr << "fast_linker: path not found: " << argv[1] << std::endl;
        return 2;
    }

    auto start = std::chrono::high_resolution_clock::now();

    // Cache mtime khusus native — tidak bentrok dengan link_cache.json milik JS.
    fs::path cacheFile = knowledgePath / "short_term" / "cache" / "link_cache_native.json";
    auto cache = loadCache(cacheFile);
    size_t cachedBefore = cache.size();

    // 1. Scan node (case-insensitive .md/.MD, tahan error filesystem)
    std::vector<KnowledgeNode> nodes;
    std::error_code iterEc;
    for (fs::recursive_directory_iterator it(knowledgePath,
             fs::directory_options::skip_permission_denied, iterEc), end;
         it != end; it.increment(iterEc)) {
        if (iterEc) { iterEc.clear(); continue; }  // folder tak terbaca → lanjut, jangan crash
        std::error_code secEc;
        bool isReg = it->is_regular_file(secEc);
        if (secEc || !isReg) continue;

        std::string filename = it->path().filename().string();
        if (!hasExtensionMd(filename)) continue;

        std::string rel = to_forward(fs::relative(it->path(), knowledgePath).string());
        if (inSkippedScope(rel)) continue;

        if (filename.rfind("NEXUS_", 0) == 0 && filename.size() > 9) {
            std::string keyword = lower(filename.substr(6, filename.size() - 3 - 6));
            if (keyword.length() > 3) nodes.push_back({it->path(), rel, keyword});
        }
    }

    // 2. Index keyword→node SEKALI. PERF-3: std::regex libstdc++ sangat lambat
    // (0,25s/file → 3556 file = 900s, kena timeout). Diganti token-position map
    // satu-pass: scan file sekali, catat posisi tiap kata, hash-lookup keyword.
    std::map<std::string, const KnowledgeNode*> byKeyword;
    for (const auto& n : nodes)
        if (!byKeyword.count(n.keyword)) byKeyword[n.keyword] = &n;

    std::cout << "Nexus Fast Linker v2.1 (native)" << std::endl;
    std::cout << "-------------------------------" << std::endl;
    std::cout << "Nodes scanned : " << nodes.size() << std::endl;

    // INCR-3 — mode sinkronisasi cache saja (dipanggil setelah step post-link).
    bool syncOnly = argc >= 3 && lower(std::string(argv[2])) == "--sync-cache";
    if (syncOnly) {
        for (const auto& n : nodes) {
            long long cur = mtimeMs(n.absPath);
            if (cur) cache[n.relPath] = cur;
        }
        saveCache(cacheFile, cache);
        std::cout << "Sync-cache mode: refreshed " << nodes.size()
                  << " entries (no linking)" << std::endl;
        return 0;
    }

    int totalModified = 0, totalSkipped = 0, sinceSave = 0;

    // 3. Cross-link (inkremental: lewati file yang mtime-nya <= cache)
    for (const auto& node : nodes) {
        long long mt = mtimeMs(node.absPath);
        auto cit = cache.find(node.relPath);
        if (mt && cit != cache.end() && mt <= cit->second) { totalSkipped++; continue; }

        std::ifstream fileIn(node.absPath);
        if (!fileIn) { continue; }
        std::string content((std::istreambuf_iterator<char>(fileIn)), std::istreambuf_iterator<char>());
        fileIn.close();

        // BUG-3 — range terlindungi: URL/teks link, inline code, blok kode, Related.
        const std::vector<Range> protectedRanges = collectProtected(content);
        auto isProtected = [&](size_t start, size_t len) {
            for (const auto& r : protectedRanges) {
                if (r.a <= start && start + len <= r.b) return true;
                if (start <= r.a && r.b <= start + len) return true;  // token melingkupi range
            }
            return false;
        };

        // PERF-3 — satu pass: kumpulkan token + POSISINYA (lowercase).
        struct Tok { size_t start; size_t len; };
        std::unordered_map<std::string, std::vector<Tok>> tokPos;
        {
            std::string tok;
            size_t tokStart = 0;
            for (size_t i = 0; i < content.size(); ++i) {
                char ch = content[i];
                if (isalnum((unsigned char)ch) || ch == '_' || ch == '-') {
                    if (tok.empty()) tokStart = i;
                    tok += (char)tolower((unsigned char)ch);
                } else {
                    if (tok.size() > 3) tokPos[tok].push_back({tokStart, tok.size()});
                    tok.clear();
                }
            }
            if (tok.size() > 3) tokPos[tok].push_back({tokStart, tok.size()});
        }

        // Cari match: iterasi token unik file (lebih sedikit dari jumlah keyword),
        // lookup keyword O(1). Relatif-path di-cache per target (fs::relative mahal).
        struct Match { size_t start; size_t len; std::string rep; };
        std::vector<Match> matches;
        std::map<const KnowledgeNode*, std::string> relCache;

        for (const auto& tv : tokPos) {
            auto kit = byKeyword.find(tv.first);
            if (kit == byKeyword.end()) continue;
            const KnowledgeNode* target = kit->second;
            if (target->absPath == node.absPath) continue;  // bukan self-link

            auto rit = relCache.find(target);
            if (rit == relCache.end())
                rit = relCache.emplace(target, get_relative_path(node.absPath, target->absPath)).first;
            const std::string& rel = rit->second;
            if (rel.empty()) continue;

            for (const Tok& t : tv.second) {
                // BUG-3 — token yang berada di dalam URL link / teks link / code /
                // blok Related tidak boleh disentuh (dulu cuma cek '[' dan ']' di
                // sebelah token, sehingga target link ikut ter-link dan menumpuk).
                if (isProtected(t.start, t.len)) continue;
                matches.push_back({t.start, t.len, "[" + content.substr(t.start, t.len) + "](" + rel + ")"});
            }
        }

        if (!matches.empty()) {
            std::sort(matches.begin(), matches.end(),
                      [](const Match& a, const Match& b) { return a.start < b.start; });
            std::string newContent;
            size_t lastPos = 0;
            for (const Match& m : matches) {           // token tidak pernah tumpang-tindih
                if (m.start < lastPos) continue;
                newContent += content.substr(lastPos, m.start - lastPos);
                newContent += m.rep;
                lastPos = m.start + m.len;
            }
            newContent += content.substr(lastPos);
            content.swap(newContent);

            std::ofstream fileOut(node.absPath);
            if (fileOut) { fileOut << content; fileOut.close(); totalModified++; }
        }
        // catat mtime SETELAH proses supaya run berikutnya skip file ini
        cache[node.relPath] = std::max(mt, mtimeMs(node.absPath));

        // ✅ Save cache periodik (tiap 250 file): kalau proses kena timeout /
        // dibunuh, progres tetap tersimpan — run berikutnya tidak mengulang.
        if (++sinceSave >= 250) { saveCache(cacheFile, cache); sinceSave = 0; }
    }

    saveCache(cacheFile, cache);

    auto endT = std::chrono::high_resolution_clock::now();
    std::chrono::duration<double> diff = endT - start;
    std::cout << "Skipped (unchanged): " << totalSkipped << std::endl;
    std::cout << "Modified: " << totalModified << " files" << std::endl;
    std::cout << "Cache entries: " << cachedBefore << " -> " << cache.size() << std::endl;
    std::cout << "Time taken: " << diff.count() << " seconds" << std::endl;
    return 0;
}
