(() => {
    const defaults = [
        { title: 'YouTube', url: 'https://m.youtube.com/', icon: '▶', theme: 'youtube' },
        { title: 'Кинопоиск', url: 'https://www.kinopoisk.ru/', icon: 'К', theme: 'kinopoisk' },
        { title: 'HDRezka', url: 'https://hdrezka.fi/', icon: 'HD', theme: 'rezka' },
        { title: 'AniLiberty', url: 'https://anilibria.top/', icon: 'A', theme: 'aniliberty' },
        { title: 'AnimeGO', url: 'https://animego.gg/', icon: 'AG' },
        { title: 'Discover', url: 'https://www.google.com/', icon: 'G' },
    ];
    const shortcutKey = 'framegen.shortcuts';
    const wallpaperKey = 'framegen.wallpaper';
    const shortcuts = document.querySelector('#shortcuts');
    const frequent = document.querySelector('#frequent');
    const visited = document.querySelector('#visited');
    const shortcutDialog = document.querySelector('#shortcut-dialog');
    const shortcutForm = document.querySelector('#shortcut-form');
    const shortcutError = document.querySelector('#shortcut-error');
    const wallpaperDialog = document.querySelector('#wallpaper-dialog');
    const wallpaperStatus = document.querySelector('#wallpaper-status');
    const siteName = document.querySelector('#site-name');
    const siteUrl = document.querySelector('#site-url');
    let custom = [];
    try {
        const saved = JSON.parse(localStorage.getItem(shortcutKey) || '[]');
        if (Array.isArray(saved)) custom = saved.filter(site => site && typeof site.title === 'string'
            && safeSite(site.url)).slice(0, 12);
    } catch {}

    function safeSite(value) {
        try {
            const url = new URL(value);
            return url.protocol === 'https:' && url.hostname && !url.username && !url.password
                && url.hostname !== location.hostname ? url : null;
        } catch { return null; }
    }

    function siteTile(site, remove) {
        const url = safeSite(site.url);
        if (!url) return null;
        const known = defaults.find(entry => new URL(entry.url).hostname.replace(/^www\.|^m\./, '')
            === url.hostname.replace(/^www\.|^m\./, ''));
        const tile = document.createElement('div');
        tile.className = 'tile glass' + (remove ? ' custom' : '');
        const link = document.createElement('a');
        link.href = url.href;
        link.title = site.title;
        const icon = document.createElement('span');
        icon.className = 'site-icon' + (known?.theme ? ' ' + known.theme : '');
        icon.textContent = known?.icon || site.title.slice(0, 1).toUpperCase();
        icon.setAttribute('aria-hidden', 'true');
        const name = document.createElement('span');
        name.className = 'tile-name';
        name.textContent = site.title;
        link.append(icon, name);
        tile.append(link);
        if (remove) {
            const button = document.createElement('button');
            button.className = 'remove';
            button.type = 'button';
            button.textContent = '×';
            button.setAttribute('aria-label', 'Удалить ярлык ' + site.title);
            button.addEventListener('click', remove);
            tile.append(button);
        }
        return tile;
    }

    function renderShortcuts() {
        shortcuts.replaceChildren(...defaults.map(site => siteTile(site)).filter(Boolean));
        custom.forEach((site, index) => {
            const tile = siteTile(site, () => {
                const updated = custom.filter((_, position) => position !== index);
                try {
                    localStorage.setItem(shortcutKey, JSON.stringify(updated));
                    custom = updated;
                    renderShortcuts();
                } catch {
                    shortcutError.textContent = 'Не удалось сохранить изменения.';
                    shortcutDialog.showModal();
                }
            });
            if (tile) shortcuts.append(tile);
        });
    }

    window.framegenHome = {
        setVisits(sites) {
            const tiles = sites.map(site => siteTile(site)).filter(Boolean);
            visited.replaceChildren(...tiles);
            frequent.hidden = tiles.length === 0;
        },
    };
    renderShortcuts();
    window.addEventListener('storage', event => {
        if (event.key === shortcutKey) {
            // The home page may be open in more than one tab.
            try {
                const sites = JSON.parse(event.newValue || '[]');
                custom = Array.isArray(sites) ? sites.filter(site => site && typeof site.title === 'string'
                    && safeSite(site.url)).slice(0, 12) : [];
                renderShortcuts();
            } catch {}
        } else if (event.key === wallpaperKey) applyWallpaper(event.newValue || '');
    });
    document.querySelector('#add').addEventListener('click', () => {
        shortcutForm.reset();
        shortcutError.textContent = '';
        shortcutDialog.showModal();
    });
    shortcutForm.addEventListener('submit', event => {
        event.preventDefault();
        const value = siteUrl.value.trim();
        const url = safeSite(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : 'https://' + value);
        const title = siteName.value.trim();
        if (!url || !title) {
            shortcutError.textContent = 'Укажи название и адрес сайта с HTTPS.';
            return;
        }
        if (custom.length >= 12 || custom.some(site => site.url === url.href)) {
            shortcutError.textContent = custom.length >= 12 ? 'Можно добавить до 12 своих ярлыков.'
                : 'Этот ярлык уже есть.';
            return;
        }
        try {
            const updated = [...custom, { title, url: url.href }];
            localStorage.setItem(shortcutKey, JSON.stringify(updated));
            custom = updated;
            renderShortcuts();
            shortcutDialog.close();
        } catch {
            shortcutError.textContent = 'Не удалось сохранить ярлык.';
        }
    });

    function applyWallpaper(value) {
        const valid = /^data:image\/jpeg;base64,[a-z\d+/=]+$/i.test(value);
        document.body.classList.toggle('wallpaper', valid);
        if (valid) document.body.style.setProperty('--wallpaper', 'url("' + value + '")');
        else document.body.style.removeProperty('--wallpaper');
    }

    try { applyWallpaper(localStorage.getItem(wallpaperKey) || ''); } catch {}
    document.querySelector('#appearance').addEventListener('click', () => {
        wallpaperStatus.textContent = '';
        wallpaperDialog.showModal();
    });
    let wallpaperRequest = 0;
    document.querySelector('#wallpaper-file').addEventListener('change', async event => {
        const selected = event.target.files[0];
        event.target.value = '';
        if (!selected) return;
        const request = ++wallpaperRequest;
        const source = URL.createObjectURL(selected);
        wallpaperStatus.textContent = '';
        try {
            const image = new Image();
            image.src = source;
            await image.decode();
            if (request !== wallpaperRequest) return;
            const factor = Math.min(1, 1440 / Math.max(image.naturalWidth, image.naturalHeight));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(image.naturalWidth * factor));
            canvas.height = Math.max(1, Math.round(image.naturalHeight * factor));
            const context = canvas.getContext('2d', { alpha: false });
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            const wallpaper = canvas.toDataURL('image/jpeg', 0.82);
            localStorage.setItem(wallpaperKey, wallpaper);
            applyWallpaper(wallpaper);
            wallpaperDialog.close();
        } catch {
            if (request === wallpaperRequest) wallpaperStatus.textContent = 'Не удалось установить эту картинку.';
        } finally {
            URL.revokeObjectURL(source);
        }
    });
    document.querySelector('#reset-wallpaper').addEventListener('click', () => {
        wallpaperRequest++;
        try {
            localStorage.removeItem(wallpaperKey);
            applyWallpaper('');
            wallpaperDialog.close();
        } catch {
            wallpaperStatus.textContent = 'Не удалось сбросить обои.';
        }
    });
    document.querySelectorAll('[data-close]').forEach(button => {
        button.addEventListener('click', () => button.closest('dialog').close());
    });
})();
