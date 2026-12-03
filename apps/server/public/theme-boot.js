// Aplica el tema y el idioma guardados antes de pintar la página (evita el destello del tema oscuro).
try { var s = JSON.parse(localStorage.getItem('vtt-settings') || '{}'); document.documentElement.dataset.theme = s.theme === 'light' ? 'light' : 'dark'; if (s.ui) document.documentElement.lang = s.ui } catch (e) { /* sin almacenamiento */ }
