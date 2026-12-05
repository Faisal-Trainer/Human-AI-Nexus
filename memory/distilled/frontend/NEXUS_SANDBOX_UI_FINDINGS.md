# Sandbox UI/UX Distilled Findings
> **VERSION**: v5 | **Last Updated**: 18/10/2026



**Date**: 2026-05-23
**[Context](../laravel/NEXUS_LARAVEL.MD)**: NEXUS Sandbox [Section](../ui-ux/NEXUS_SECTION.MD) 1 generated 11 TALL Stack web applications, all of which failed the UX/UI quality check. The resulting applications were merely default [Laravel](../laravel/NEXUS_LARAVEL.MD) boilerplate pages with haphazardly injected [Livewire](../ui-ux/NEXUS_LIVEWIRE.MD) components.

## Critical Findings
1. **Broken Boilerplate**: Agen tidak menghapus halaman dokumentasi bawaan [Laravel](../laravel/NEXUS_LARAVEL.MD) (`welcome.[blade](../security/NEXUS_SECURITY.MD).php` dengan link ke Laracasts/[Laravel](../laravel/NEXUS_LARAVEL.MD) News). Hal ini membuat aplikasi terlihat seperti *scaffold* awal, bukan produk akhir (MVP).
2. **Missing Application [Shell](../database/NEXUS_DATABASE.MD)**: Tidak ada satupun aplikasi yang menggunakan struktur `layouts/app.[blade](../security/NEXUS_SECURITY.MD).php`. Akibatnya, aplikasi tidak memiliki *[navbar](../ui-ux/NEXUS_NAVBAR.MD)*, *[footer](../ui-ux/NEXUS_FOOTER.MD)*, navigasi, atau kerangka UI ([Shell](../database/NEXUS_DATABASE.MD)) yang layak.
3. **Mangled [HTML](../security/NEXUS_SECURITY.MD) Injection**: Karena struktur [HTML](../security/NEXUS_SECURITY.MD) yang kacau, injeksi tag `<[livewire](../ui-ux/NEXUS_LIVEWIRE.MD):...>` malah merusak *tag* `<body>` dan `<div>`.

## TALL Stack UI/UX Guardrails
Untuk generasi kode selanjutnya (terutama agen `[ux-engineer](../ui-ux/NEXUS_UX-ENGINEER.MD)` dan `[pipeline-architect](../security/NEXUS_SECURITY.MD)`), **patuhi aturan ketat berikut**:

1. **Wajib Hapus Boilerplate**: Setiap kali membuat aplikasi baru, halaman bawaan `welcome.[blade](../security/NEXUS_SECURITY.MD).php` **HARUS DIHAPUS TOTAL** isinya dan diganti dengan desain halaman depan/Dashboard yang relevan dengan aplikasi (menggunakan [Tailwind](../ui-ux/NEXUS_TAILWIND.MD) CSS murni atau desain modern).
2. **Wajib Gunakan [Layout](../ui-ux/NEXUS_LAYOUT.MD)**: Selalu pastikan aplikasi memiliki sebuah [layout](../ui-ux/NEXUS_LAYOUT.MD) utama (contoh: `resources/[views](./NEXUS_VIEWS.MD)/components/layouts/app.[blade](../security/NEXUS_SECURITY.MD).php`). [Layout](../ui-ux/NEXUS_LAYOUT.MD) ini harus memiliki `<head>`, `<body>`, [Navbar](../ui-ux/NEXUS_NAVBAR.MD)/[Header](../ui-ux/NEXUS_HEADER.MD) yang berfungsi, [slot](../ui-ux/NEXUS_SLOT.MD) utama (`{{ $[slot](../ui-ux/NEXUS_SLOT.MD) }}`), dan [footer](../ui-ux/NEXUS_FOOTER.MD).
3. **[Routing](../security/NEXUS_ROUTING.MD) yang Layak**: Halaman utama (`/`) tidak boleh sekadar me-*render* komponen acak. Halaman utama harus berupa `Dashboard` atau `Landing Page` yang memiliki tautan menuju fitur-fitur lainnya.
4. **Desain Elegan & Premium**: Gunakan komponen modern dari [skill](../security/NEXUS_SKILL.MD) `modern-web-guidance`. Jangan biarkan halaman berwarna putih polos dengan sebuah [form](../ui-ux/NEXUS_FORM.MD) di tengah layar tanpa styling padding/margin yang proporsional. Gunakan [Glassmorphism](../ui-ux/NEXUS_GLASSMORPHISM.MD), animasi mikro, dan skema warna (*[color](../ui-ux/NEXUS_COLOR.MD) palette*) yang harmoni.

*Catatan: Kesalahan teknis di sisi Engine (auto-wiring yang merusak tag [HTML](../security/NEXUS_SECURITY.MD)) telah diselesaikan secara fisik di `ExecutionPhase.js`.*


---
> **METADATA (NEXUS SEMANTIC TAGS)**: [ui-ux]
