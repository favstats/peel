// Runs before the page is drawn, so that it doesn't flash blue for people who picked another colour.
try { document.documentElement.dataset.paper = JSON.parse(localStorage.getItem('peel')).paper ?? 'blue'; } catch { /* nothing saved yet */ }
