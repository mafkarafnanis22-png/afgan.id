document.addEventListener('DOMContentLoaded', () => {
    const modal = document.getElementById('award-modal');
    const modalImg = document.getElementById('award-modal-img');
    const modalTitle = document.getElementById('award-modal-title');
    const modalDesc = document.getElementById('award-modal-desc');
    const grid = document.getElementById('award-grid');

    if (!modal || !grid) return;

    function openModal(card) {
        const img = card.querySelector('.award-card__image img');
        modalImg.src = img.src;
        modalImg.alt = img.alt;
        modalTitle.textContent = card.querySelector('.award-card__title').textContent;
        modalDesc.textContent = card.querySelector('.award-card__desc').textContent.trim();
        modal.hidden = false;
        document.body.style.overflow = 'hidden';
    }

    function closeModal() {
        modal.hidden = true;
        modalImg.src = '';
        document.body.style.overflow = '';
    }

    grid.addEventListener('click', (e) => {
        const card = e.target.closest('[data-award]');
        if (card) openModal(card);
    });

    modal.addEventListener('click', (e) => {
        if (e.target.closest('[data-close-modal]')) closeModal();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !modal.hidden) closeModal();
    });
});