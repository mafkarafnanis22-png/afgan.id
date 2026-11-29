/* =====================================================
   NOTES.JS - Public notes, replies, admin & statistik
   Firebase Firestore + Auth (compat SDK)
   ===================================================== */
(function () {
    "use strict";

    const firebaseConfig = {
        apiKey: "AIzaSyBEIuoz6kjsRee3V2rUbXZwiAXO4jB6dSg",
        authDomain: "afgan-id.firebaseapp.com",
        projectId: "afgan-id",
        storageBucket: "afgan-id.firebasestorage.app",
        messagingSenderId: "534933383721",
        appId: "1:534933383721:web:c8a78e8f821a4495c30a38",
        measurementId: "G-YJSRDREDFP"
    };

    firebase.initializeApp(firebaseConfig);
    const db = firebase.firestore();
    const auth = typeof firebase.auth === "function" ? firebase.auth() : null;

    const NOTES = "public_notes";
    const OWNER_ID = "owner-afgan-pinned";
    const OWNER_NAME = "AFGAN";
    const ADMIN_EMAIL = "afkarafnani57@gmail.com";
    const CHART_MAX_POINTS = 40;
    const DEFAULT_SUBTITLE = "Pesanmu akan tampil di sisi kiri";

    const AUTH_ERRORS = {
        "auth/invalid-credential": "Email atau password salah.",
        "auth/wrong-password": "Email atau password salah.",
        "auth/user-not-found": "Email atau password salah.",
        "auth/invalid-email": "Format email tidak valid.",
        "auth/too-many-requests": "Terlalu banyak percobaan. Coba lagi beberapa menit lagi.",
        "auth/operation-not-allowed": "Metode Email/Password belum diaktifkan di Firebase Console.",
        "auth/unauthorized-domain": "Domain ini belum terdaftar di Authorized domains Firebase.",
        "auth/network-request-failed": "Koneksi bermasalah. Periksa internet lalu coba lagi."
    };

    /* ---------- DOM ---------- */
    const notesList = document.getElementById("notes-list");
    const notesCount = document.getElementById("notes-count");
    const form = document.getElementById("note-form");
    const nameInput = document.getElementById("note-name");
    const messageInput = document.getElementById("note-message");
    const charCurrent = document.getElementById("char-current");
    const submitBtn = document.getElementById("submit-btn");
    const btnText = submitBtn.querySelector(".btn-text");
    const btnLoading = submitBtn.querySelector(".btn-loading");
    const formTitle = document.getElementById("form-title");
    const formSubtitle = document.getElementById("form-subtitle");
    const replyingTo = document.getElementById("replying-to");
    const replyNameEl = document.getElementById("reply-name");
    const cancelReplyBtn = document.getElementById("cancel-reply");
    const toast = document.getElementById("toast");
    const toastMessage = document.getElementById("toast-message");
    const toastIcon = toast.querySelector(".toast__icon");

    /* ---------- State ---------- */
    let notes = [];
    let replyToId = null;
    let isAdmin = false;
    let loaded = false;
    let knownIds = new Set();
    let lastTotal = -1;
    let renderQueued = false;
    const replyUnsubs = new Map();

    /* ---------- Helpers ---------- */
    const escapeHTML = (s) =>
        String(s ?? "").replace(/[&<>"']/g, (c) =>
            ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    const getInitials = (name) =>
        String(name || "?").trim().split(/\s+/).slice(0, 2)
            .map((w) => (w[0] || "").toUpperCase()).join("") || "?";

    const isAdminUser = (u) =>
        !!u && (u.email || "").toLowerCase() === ADMIN_EMAIL.toLowerCase();

    function timeAgo(ts) {
        const s = Math.floor((Date.now() - ts) / 1000);
        if (s < 10) return "baru saja";
        if (s < 60) return `${s} detik lalu`;
        const m = Math.floor(s / 60);
        if (m < 60) return `${m} menit lalu`;
        const h = Math.floor(m / 60);
        if (h < 24) return `${h} jam lalu`;
        const d = Math.floor(h / 24);
        if (d < 7) return `${d} hari lalu`;
        return new Date(ts).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
    }

    /* ---------- Toast (selalu di layer paling atas) ---------- */
    // Dipindah ke <body> dan memakai popover (top layer) supaya tidak
    // tertimpa navbar, canvas lanyard, maupun dialog admin.
    document.body.appendChild(toast);
    toast.setAttribute("popover", "manual");
    let toastTimer;

    function showToast(msg, type = "success") {
        toastMessage.textContent = msg;
        toast.dataset.type = type;
        toastIcon.textContent = type === "error" ? "!" : "✓";
        toast.hidden = false;
        try {
            if (toast.matches(":popover-open")) toast.hidePopover();
            toast.showPopover();
        } catch (_) { /* browser lama: fallback ke z-index */ }
        toast.classList.remove("is-visible");
        void toast.offsetWidth;
        toast.classList.add("is-visible");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            try { toast.hidePopover(); } catch (_) { }
            toast.hidden = true;
        }, 3500);
    }

    /* ---------- Insight (statistik + grafik) ---------- */
    const insights = document.createElement("section");
    insights.className = "notes__insights";
    insights.setAttribute("aria-label", "Ringkasan aktivitas");
    insights.innerHTML = `
        <dl class="notes__figures">
            <div><dt>Komentator</dt><dd id="stat-people">0</dd></div>
            <div><dt>Catatan</dt><dd id="stat-notes">0</dd></div>
            <div><dt>Balasan</dt><dd id="stat-replies">0</dd></div>
        </dl>
        <figure class="notes__chart">
            <figcaption>
Note Chart</figcaption>
            <div id="notes-chart"></div>
        </figure>`;
    document.querySelector(".notes__layout").before(insights);

    function computeStats() {
        const people = new Set();
        const events = [];
        let topLevel = 0, replies = 0;
        notes.forEach((n) => {
            if (!n.isOwner) {
                topLevel++; events.push(n.timestamp);
                people.add(String(n.name).trim().toLowerCase());
            }
            (n.replies || []).forEach((r) => {
                if (r.isOwner) return;
                replies++; events.push(r.timestamp);
                people.add(String(r.name).trim().toLowerCase());
            });
        });
        events.sort((a, b) => a - b);
        return { people: people.size, topLevel, replies, events };
    }

    function renderChart(events) {
        const box = document.getElementById("notes-chart");
        const total = events.length;
        if (!total) {
            box.innerHTML = `<p class="chart-empty">Grafik muncul setelah ada komentar pertama.</p>`;
            lastTotal = 0;
            return;
        }
        const shown = events.slice(-CHART_MAX_POINTS);
        const offset = total - shown.length;
        const vals = [offset, ...shown.map((_, i) => offset + i + 1)];
        const W = 600, H = 170, L = 30, R = 12, T = 14, B = 26;
        const x = (i) => L + (i / (vals.length - 1)) * (W - L - R);
        const y = (v) => T + (1 - (v - offset) / (total - offset)) * (H - T - B);
        const pts = vals.map((v, i) => [x(i).toFixed(1), y(v).toFixed(1)]);
        const line = "M" + pts.map((p) => p.join(",")).join(" L");
        const base = H - B;
        const area = `${line} L${pts[pts.length - 1][0]},${base} L${pts[0][0]},${base} Z`;
        const fmt = (t) => new Date(t).toLocaleDateString("id-ID", { day: "numeric", month: "short" });
        const last = pts[pts.length - 1];
        const grow = total > lastTotal;
        lastTotal = total;

        box.innerHTML = `
            <svg class="${grow ? "is-grow" : ""}" viewBox="0 0 ${W} ${H}" role="img"
                 aria-label="Grafik total komentar, saat ini ${total}">
                <line class="chart-grid" x1="${L}" x2="${W - R}" y1="${T}" y2="${T}"/>
                <line class="chart-grid" x1="${L}" x2="${W - R}" y1="${(T + base) / 2}" y2="${(T + base) / 2}"/>
                <line class="chart-grid" x1="${L}" x2="${W - R}" y1="${base}" y2="${base}"/>
                <text class="chart-label" x="${L - 8}" y="${T + 4}" text-anchor="end">${total}</text>
                <text class="chart-label" x="${L - 8}" y="${base + 4}" text-anchor="end">${offset}</text>
                <text class="chart-label" x="${L}" y="${H - 6}">${fmt(shown[0])}</text>
                <text class="chart-label" x="${W - R}" y="${H - 6}" text-anchor="end">${fmt(shown[shown.length - 1])}</text>
                <path class="chart-area" d="${area}"/>
                <path class="chart-line" d="${line}" pathLength="1"/>
                <circle class="chart-dot" cx="${last[0]}" cy="${last[1]}" r="4.5"/>
            </svg>`;
    }

    function updateInsights() {
        const s = computeStats();
        document.getElementById("stat-people").textContent = s.people;
        document.getElementById("stat-notes").textContent = s.topLevel;
        document.getElementById("stat-replies").textContent = s.replies;
        renderChart(s.events);
    }

    /* ---------- Firestore (realtime) ---------- */
    async function ensureOwnerNote() {
        const ref = db.collection(NOTES).doc(OWNER_ID);
        if ((await ref.get()).exists) return;
        await ref.set({
            id: OWNER_ID, name: OWNER_NAME, message: "Halo semua selamat datang😁",
            timestamp: Date.now() - 86400000, isOwner: true, isPinned: true
        });
    }

    function watchReplies(id) {
        const unsub = db.collection(NOTES).doc(id).collection("replies")
            .orderBy("timestamp", "asc")
            .onSnapshot((snap) => {
                const note = notes.find((n) => n.id === id);
                if (!note) return;
                note.replies = snap.docs.map((r) => ({ ...r.data(), id: r.id }));
                scheduleRender();
            }, (err) => console.error("Replies error:", err));
        replyUnsubs.set(id, unsub);
    }

    function loadNotesRealtime() {
        db.collection(NOTES).orderBy("timestamp", "desc").onSnapshot((snap) => {
            const seen = new Set();
            notes = snap.docs.map((d) => {
                seen.add(d.id);
                if (!replyUnsubs.has(d.id)) watchReplies(d.id);
                const prev = notes.find((n) => n.id === d.id);
                return { ...d.data(), id: d.id, replies: prev ? prev.replies : [] };
            });
            replyUnsubs.forEach((unsub, id) => {
                if (!seen.has(id)) { unsub(); replyUnsubs.delete(id); }
            });
            loaded = true;
            scheduleRender();
        }, (err) => {
            console.error("Error loading notes:", err);
            showToast("Catatan gagal dimuat. Muat ulang halaman.", "error");
        });
    }

    /* ---------- Render ---------- */
    function scheduleRender() {
        if (renderQueued) return;
        renderQueued = true;
        requestAnimationFrame(() => { renderQueued = false; renderNotes(); });
    }

    const TRASH = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>`;
    const OWNER_BADGE = `<span class="note-card__badge">Owner</span>`;

    function renderNotes() {
        if (!loaded) return;
        notesList.querySelectorAll(".note-card, .notes__empty").forEach((c) => c.remove());
        notesCount.textContent = `${notes.length} catatan`;

        if (!notes.length) {
            notesList.insertAdjacentHTML("beforeend",
                `<div class="notes__empty"><p>Belum ada catatan. Tulis yang pertama.</p></div>`);
        }

        [...notes].sort((a, b) => (b.isPinned === true) - (a.isPinned === true) || b.timestamp - a.timestamp)
            .forEach((note) => {
                const card = createNoteCard(note);
                if (knownIds.size && !knownIds.has(note.id)) card.classList.add("is-new");
                notesList.appendChild(card);
            });

        knownIds = new Set(notes.map((n) => n.id));
        updateInsights();
    }

    function createNoteCard(note) {
        const card = document.createElement("article");
        card.className = "note-card" + (note.isPinned ? " note-card--pinned" : "");
        card.dataset.id = note.id;

        const replies = (note.replies || []).map((r) => `
            <div class="reply-item" data-reply-id="${escapeHTML(r.id)}">
                <div class="reply-item__avatar">${escapeHTML(getInitials(r.name))}</div>
                <div class="reply-item__content">
                    <div class="reply-item__header">
                        <div>
                            <span class="reply-item__name">${escapeHTML(r.name)}</span>
                            ${r.isOwner ? OWNER_BADGE : ""}
                            <span class="reply-item__time">${timeAgo(r.timestamp)}</span>
                        </div>
                        ${isAdmin ? `<button class="note-delete-btn" data-delete-reply="${escapeHTML(r.id)}"
                            data-parent="${escapeHTML(note.id)}" title="Hapus balasan" aria-label="Hapus balasan">${TRASH}</button>` : ""}
                    </div>
                    <p class="reply-item__message">${escapeHTML(r.message)}</p>
                </div>
            </div>`).join("");

        card.innerHTML = `
            <div class="note-card__header">
                <div class="note-card__avatar">${escapeHTML(getInitials(note.name))}</div>
                <div class="note-card__meta">
                    <div class="note-card__name-row">
                        <span class="note-card__name">${escapeHTML(note.name)}</span>
                        ${note.isOwner ? OWNER_BADGE : ""}
                        ${note.isPinned ? `<span class="note-card__pin" title="Disematkan">📌</span>` : ""}
                    </div>
                    <div class="note-card__time">${timeAgo(note.timestamp)}</div>
                </div>
                ${isAdmin && note.id !== OWNER_ID ? `<button class="note-delete-btn note-delete-btn--main"
                    data-delete-note="${escapeHTML(note.id)}" title="Hapus catatan" aria-label="Hapus catatan">${TRASH}</button>` : ""}
            </div>
            <p class="note-card__message">${escapeHTML(note.message)}</p>
            <div class="note-card__actions">
                <button class="note-card__reply-btn" data-reply="${escapeHTML(note.id)}" data-name="${escapeHTML(note.name)}">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                    Balas
                </button>
            </div>
            ${replies ? `<div class="note-card__replies">${replies}</div>` : ""}`;
        return card;
    }

    /* ---------- Hapus (khusus admin) ---------- */
    async function deleteNote(id) {
        if (!isAdmin) return showToast("Hanya admin yang bisa menghapus", "error");
        if (id === OWNER_ID) return showToast("Catatan Owner tidak bisa dihapus", "error");
        try {
            const rs = await db.collection(NOTES).doc(id).collection("replies").get();
            await Promise.all(rs.docs.map((d) => d.ref.delete()));
            await db.collection(NOTES).doc(id).delete();
            showToast("Catatan dihapus");
        } catch (err) {
            console.error(err);
            showToast("Gagal menghapus. Periksa Firestore Rules.", "error");
        }
    }

    async function deleteReply(parentId, replyId) {
        if (!isAdmin) return showToast("Hanya admin yang bisa menghapus", "error");
        try {
            await db.collection(NOTES).doc(parentId).collection("replies").doc(replyId).delete();
            showToast("Balasan dihapus");
        } catch (err) {
            console.error(err);
            showToast("Gagal menghapus. Periksa Firestore Rules.", "error");
        }
    }

    /* ---------- Admin: dialog login ---------- */
    const adminBtn = document.createElement("button");
    adminBtn.type = "button";
    adminBtn.className = "admin-toggle";
    adminBtn.textContent = "Masuk admin";
    const headerRight = document.createElement("div");
    headerRight.className = "notes__header-right";
    notesCount.replaceWith(headerRight);
    headerRight.append(notesCount, adminBtn);

    const dialog = document.createElement("dialog");
    dialog.className = "admin-dialog";
    dialog.innerHTML = `
        <form id="admin-form" novalidate>
            <h3 class="admin-dialog__title">Masuk sebagai admin</h3>
            <p class="admin-dialog__desc">Khusus pemilik situs untuk mengelola catatan.</p>
            <label for="admin-email">Email</label>
            <input type="email" id="admin-email" autocomplete="username" required>
            <label for="admin-password">Password</label>
            <input type="password" id="admin-password" autocomplete="current-password" required>
            <p class="admin-dialog__error" id="admin-error" role="alert" hidden></p>
            <div class="admin-dialog__actions">
                <button type="button" class="admin-dialog__cancel" id="admin-cancel">Batal</button>
                <button type="submit" class="btn btn--primary" id="admin-submit">Masuk</button>
            </div>
        </form>`;
    document.body.appendChild(dialog);

    const adminForm = dialog.querySelector("#admin-form");
    const adminEmail = dialog.querySelector("#admin-email");
    const adminPass = dialog.querySelector("#admin-password");
    const adminError = dialog.querySelector("#admin-error");
    const adminSubmit = dialog.querySelector("#admin-submit");

    function showAdminError(msg) {
        adminError.textContent = msg;
        adminError.hidden = false;
    }

    async function adminLogin(email, password) {
        if (!auth) return "Firebase Auth belum dimuat. Tambahkan firebase-auth-compat.js di HTML.";
        try {
            const cred = await auth.signInWithEmailAndPassword(email, password);
            if (!isAdminUser(cred.user)) {
                await auth.signOut();
                return "Akun ini bukan akun admin situs.";
            }
            return null;
        } catch (err) {
            console.error("Admin login:", err.code, err);
            return AUTH_ERRORS[err.code] || `Login gagal (${err.code || "unknown"}).`;
        }
    }

    adminBtn.addEventListener("click", () => {
        if (isAdmin) {
            auth.signOut().then(() => showToast("Anda sudah keluar dari mode admin"));
            return;
        }
        adminError.hidden = true;
        dialog.showModal();
        adminEmail.focus();
    });

    dialog.querySelector("#admin-cancel").addEventListener("click", () => dialog.close());

    adminForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        adminError.hidden = true;
        const email = adminEmail.value.trim();
        const pass = adminPass.value;
        if (!email || !pass) return showAdminError("Isi email dan password.");

        adminSubmit.disabled = true;
        adminSubmit.textContent = "Memproses…";
        const error = await adminLogin(email, pass);
        adminSubmit.disabled = false;
        adminSubmit.textContent = "Masuk";

        if (error) return showAdminError(error);
        adminPass.value = "";
        dialog.close();
        showToast("Login berhasil. Mode admin aktif.");
    });

    /* ---------- Admin: state ---------- */
    function applyIdentity() {
        if (isAdmin) {
            nameInput.value = OWNER_NAME;
            nameInput.readOnly = true;
        } else if (nameInput.readOnly) {
            nameInput.readOnly = false;
            nameInput.value = "";
        }
    }

    function resetFormHeading() {
        formTitle.textContent = "Tulis Catatan";
        formSubtitle.textContent = isAdmin
            ? "Mode admin aktif. Pesanmu tampil sebagai Owner."
            : DEFAULT_SUBTITLE;
    }

    function syncAdminUI() {
        adminBtn.textContent = isAdmin ? "Keluar admin" : "Masuk admin";
        adminBtn.classList.toggle("is-active", isAdmin);
        applyIdentity();
        if (!replyToId) resetFormHeading();
        scheduleRender();
    }

    if (auth) {
        auth.onAuthStateChanged((user) => {
            isAdmin = isAdminUser(user);
            syncAdminUI();
            if (isAdmin) ensureOwnerNote().catch(console.error);
        });
    } else {
        console.error("firebase.auth tidak ditemukan. Pastikan firebase-auth-compat.js dimuat sebelum notes.js.");
    }

    /* ---------- Form ---------- */
    function setReplyMode(id, name) {
        replyToId = id;
        replyNameEl.textContent = name;
        replyingTo.hidden = false;
        formTitle.textContent = "Balas Catatan";
        formSubtitle.textContent = `Membalas pesan dari ${name}`;
        messageInput.focus();
    }

    function clearReplyMode() {
        replyToId = null;
        replyingTo.hidden = true;
        resetFormHeading();
    }

    messageInput.addEventListener("input", () => {
        const len = messageInput.value.length;
        charCurrent.textContent = len;
        const counter = charCurrent.parentElement;
        counter.classList.toggle("warning", len > 400);
        counter.classList.toggle("danger", len > 480);
    });

    cancelReplyBtn.addEventListener("click", clearReplyMode);

    notesList.addEventListener("click", (e) => {
        const replyBtn = e.target.closest("[data-reply]");
        if (replyBtn) return setReplyMode(replyBtn.dataset.reply, replyBtn.dataset.name);

        const delNote = e.target.closest("[data-delete-note]");
        if (delNote) {
            if (confirm("Hapus catatan ini beserta semua balasannya?")) deleteNote(delNote.dataset.deleteNote);
            return;
        }

        const delReply = e.target.closest("[data-delete-reply]");
        if (delReply && confirm("Hapus balasan ini?")) {
            deleteReply(delReply.dataset.parent, delReply.dataset.deleteReply);
        }
    });

    form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const name = nameInput.value.trim();
        const message = messageInput.value.trim();

        if (!name || !message) return showToast("Nama dan catatan wajib diisi", "error");

        submitBtn.disabled = true;
        btnText.hidden = true;
        btnLoading.hidden = false;

        const isReplying = !!replyToId;
        try {
            const payload = { name, message, timestamp: Date.now(), isOwner: isAdmin };

            if (isReplying) {
                const ref = db.collection(NOTES).doc(replyToId).collection("replies").doc();
                await ref.set({ id: ref.id, ...payload });
            } else {
                const ref = db.collection(NOTES).doc();
                await ref.set({ id: ref.id, ...payload, isPinned: false });
            }

            form.reset();
            charCurrent.textContent = "0";
            clearReplyMode();
            applyIdentity();
            showToast(isReplying ? "Balasan terkirim" : "Catatan terkirim");
            notesList.scrollTo({ top: 0, behavior: "smooth" });
        } catch (err) {
            console.error(err);
            showToast("Gagal mengirim. Coba lagi sebentar.", "error");
        } finally {
            submitBtn.disabled = false;
            btnText.hidden = false;
            btnLoading.hidden = true;
        }
    });

    /* ---------- Init ---------- */
    loadNotesRealtime();
    setInterval(scheduleRender, 60000); // segarkan "x menit lalu"
})();
