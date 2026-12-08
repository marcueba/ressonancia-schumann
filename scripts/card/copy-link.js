const canonical = new URL(document.querySelector('link[rel="canonical"]').href);
const copyLink = document.getElementById('copy-link');
const isPreview = location.origin !== canonical.origin;
if (isPreview) copyLink.textContent = 'Copiar link da prévia';

copyLink.addEventListener('click', async () => {
  const status = document.getElementById('copy-status');
  try {
    await navigator.clipboard.writeText(isPreview ? location.origin + location.pathname : canonical.href);
    status.textContent = isPreview ? 'Link local copiado.' : 'Link copiado.';
  } catch {
    status.textContent = 'Copie o endereço da barra do navegador.';
  }
});
