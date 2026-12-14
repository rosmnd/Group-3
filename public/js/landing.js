import { initTheme, createThemeToggle } from './theme.js';

initTheme();
document.querySelector('#themeSlot').append(createThemeToggle());
