/* Monta la herramienta de cabida en la página de doT+ (#cabida-dotplus). */
import { createRoot } from 'react-dom/client';
import App from './App';

function montar() {
  const el = document.getElementById('cabida-dotplus');
  if (!el || el.dataset.montado) return;
  el.dataset.montado = '1';
  el.innerHTML = '';
  createRoot(el).render(<App />);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar);
else montar();
