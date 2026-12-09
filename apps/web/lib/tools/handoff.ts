/** Araçlar sayfasındaki bırakma kutusundan seçilen dosyaları araca taşır (sayfa geçişinde bellekte durur). */
let pending: File[] | null = null;
export function setPending(f: File[]) { pending = f; }
export function takePending(): File[] { const p = pending || []; pending = null; return p; }
