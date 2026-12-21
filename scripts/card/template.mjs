import { domain, displayTime, tomskSource } from './dados.mjs';
import { shareAlt, shareDescription, shareTitle } from './share-image.mjs';

const html = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
const heading = 'RESSONÂNCIA SCHUMANN';
const subtitle = 'Monitoramento Diário da Terra';
const status = {
  available: 'Dados recentes', partial: 'Dados parciais', stale: 'Dados antigos',
  unavailable: 'Indisponível',
};
function scientific(value) {
  const [coefficient, exponent] = value.toExponential(2).split('e');
  const superscript = '⁰¹²³⁴⁵⁶⁷⁸⁹';
  const formattedExponent = String(Number(exponent)).replace(/\d/g, n => superscript[n]).replace('-', '⁻');
  return `${coefficient.replace('.', ',')} × 10${formattedExponent} W/m²`;
}

function metric({ id, heading, data, product, value, context }) {
  const stale = data.availability === 'stale';
  const missing = data.availability === 'unavailable';
  const clock = data.observedAt
    ? `${stale ? 'Última observação' : 'Observação'}<time datetime="${html(data.observedAt)}">${html(displayTime(data.observedAt))}</time>`
    : 'Horário observacional indisponível';
  return `<section class="metric" data-metric="${id}" data-state="${data.availability}">
    <h2>${heading}</h2>
    <p class="product">${html(product)}</p>
    <div class="reading"><div>
      <p class="value">${html(missing ? '—' : value)}</p>
      <p class="context">${html(missing ? 'Sem medida validada' : context)}</p>
    </div><div class="timing">
      <p class="observation">${clock}</p>
      <p class="state${data.availability === 'available' ? '' : ' warning'}">${html(status[data.availability])}</p>
      ${data.otherProductsPartial ? '<p class="detail">Outros produtos NOAA parciais</p>' : ''}
    </div></div></section>`;
}

function renderTomskReference() {
  return `<section class="station" data-presentation="source_link">
    <div><h2>Tomsk · SOS-70</h2><p>Consulte o espectrograma na fonte oficial.</p></div>
    <a class="station-link" href="${html(tomskSource)}">sos70.ru</a>
  </section>`;
}

function renderSpectrograms({ bgs, tomsk }) {
  const dateLabel = entry => entry.observedPeriod.date.split('-').reverse().join('/');
  const channels = bgs.map(entry => {
    const label = entry.channel === 'north' ? 'Norte' : 'Leste';
    return `<figure class="bgs-channel">
      <figcaption><strong>BGS · ${label}</strong> <time datetime="${html(entry.observedPeriod.date)}">${html(dateLabel(entry))}</time></figcaption>
      <img src="${html(entry.src)}" data-original="${html(entry.sha256)}" alt="Espectrograma BGS ${label} de ${html(dateLabel(entry))}">
    </figure>`;
  }).join('');
  return `<section class="spectrograms" aria-label="Espectrogramas de referência">
    ${tomsk ? `<figure class="tomsk">
      <figcaption><strong>${html(tomsk.credit)}</strong><span>Eixo: ${html(tomsk.axisLabel)} · Imagem antiga · Horário não confirmado</span></figcaption>
      <img src="${html(tomsk.src)}" data-original="${html(tomsk.sha256)}" alt="Espectrograma SOS-70, eixo de ${html(tomsk.axisLabel)}. Horário observacional não confirmado.">
    </figure>` : renderTomskReference()}
    <section class="bgs" aria-label="Cópias arquivadas de Eskdalemuir">
      <div class="bgs-grid">${channels}</div>
      <p class="bgs-credit">Arquivo · ${html(bgs[0].credit)} · Uso não comercial</p>
    </section>
  </section>`;
}

/** @param {{ data: any, generatedAt: string, css: string, format?: string, spectrograms?: { bgs: any[], tomsk: any }, localPreview?: boolean }} options */
export function renderCard({ data, generatedAt, css, format = 'vertical', spectrograms, localPreview = false }) {
  const { solar, geomagnetica } = data;
  const view = [
    { id: 'solar', heading: 'Atividade solar', data: solar,
      product: solar.satellite ? `Raios X · GOES-${solar.satellite} · 0,1–0,8 nm` : 'Raios X · NOAA/GOES',
      value: solar.value?.replace('.', ','), context: solar.flux ? scientific(solar.flux) : null },
    { id: 'geomagnetica', heading: 'Atividade geomagnética', data: geomagnetica, product: 'Índice Kp · NOAA',
      value: geomagnetica.value?.toLocaleString('pt-BR', { maximumFractionDigits: 2 }), context: geomagnetica.classification },
  ];
  const editionLabel = localPreview ? 'PRÉVIA LOCAL · NÃO REDISTRIBUIR' : spectrograms?.tomsk ? 'SOS-70 · USO AUTORIZADO' : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${heading} · ${subtitle}</title><style>${css}</style></head>
  <body><main class="poster" data-format="${format}"${spectrograms ? ` data-spectrograms data-tomsk="${spectrograms.tomsk ? 'image' : 'reference'}"` : ''}>
    <header class="masthead"><h1><span>RESSONÂNCIA</span> <span>SCHUMANN</span></h1><p class="subtitle">${subtitle}</p>
      <p class="generated">Gerado em ${html(displayTime(generatedAt))}${editionLabel ? `<strong class="edition-label">${editionLabel}</strong>` : ''}</p></header>
    ${spectrograms ? renderSpectrograms(spectrograms) : ''}
    <div class="metrics">${view.map(metric).join('')}</div>
    ${spectrograms ? '' : renderTomskReference()}
    <footer><strong>${domain}</strong><p>Dados solares e geomagnéticos · NOAA/SWPC</p></footer>
  </main></body></html>`;
}

export function renderPage(snapshot) {
  const { id, generatedAt, data, spectrograms } = snapshot;
  const canonical = `https://${domain}/cartao/${id}`;
  const shareImage = snapshot.sharingImages?.at(-1);
  const ogImage = shareImage?.publicUrl ?? `${canonical}/og.png`;
  const title = `${heading} · ${subtitle} · ${displayTime(generatedAt)}`;
  const description = spectrograms
    ? 'Espectrogramas de Tomsk (SOS-70) e Eskdalemuir (BGS Norte e Leste), com dados solares e geomagnéticos da NOAA.'
    : 'Observações solares e geomagnéticas da NOAA com seus horários e link para a fonte oficial de Tomsk.';
  const imageAlt = spectrograms
    ? 'Cartão Ressonância Schumann com espectrogramas SOS-70 e BGS e indicadores solares e geomagnéticos NOAA.'
    : 'Cartão Ressonância Schumann com indicadores da NOAA e referência para o espectrograma do SOS-70.';
  const imagePath = `/cartao/${id}/card.png`;
  const summarize = sensor => sensor.observedAt ? displayTime(sensor.observedAt) : 'Horário indisponível';
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${html(title)}</title>
<meta name="robots" content="noindex, follow">
<link rel="canonical" href="${html(canonical)}">
<meta property="og:type" content="website"><meta property="og:title" content="${html(shareImage ? shareTitle(generatedAt) : title)}">
<meta property="og:description" content="${html(shareImage ? shareDescription : description)}"><meta property="og:url" content="${html(canonical)}">
<meta property="og:image" content="${html(ogImage)}"><meta property="og:image:type" content="${shareImage ? 'image/jpeg' : 'image/png'}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${html(shareImage ? shareAlt : imageAlt)}">
<meta name="description" content="${html(description)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${html(ogImage)}">
<style>
:root{color:#eef8fa;background:#08131f;font:16px/1.5 system-ui;color-scheme:dark}
*{box-sizing:border-box} body{margin:0} main{max-width:1020px;margin:auto;padding:clamp(16px,4vw,36px)}
h1{font-size:clamp(25px,5vw,42px);line-height:1.15;margin:0} p{color:#afc6d4;margin:7px 0 16px}
.actions{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:16px;align-items:center}
.actions a,.actions button{font:inherit;font-weight:600;border:1px solid #477b7d;border-radius:8px;padding:8px 14px;color:#a5f2e7;background:#102735;text-decoration:none;cursor:pointer}
a{color:#a5f2e7}.preview{display:block;width:min(100%,730px);height:auto;border:1px solid #34505f;border-radius:10px}
small{display:block;color:#afc6d4;overflow-wrap:anywhere} details{margin-top:18px} summary{cursor:pointer}
</style></head>
<body><main><h1>${heading}</h1><p>${subtitle}</p>
<p>Gerado em <time datetime="${html(generatedAt)}">${html(displayTime(generatedAt))}</time>. Os estados abaixo correspondem ao momento da geração.</p>
<div class="actions"><a href="${imagePath}?download=1" download="schumann-${id}.png">Baixar PNG</a>
<button type="button" id="copy-link">Copiar link do cartão</button><span role="status" id="copy-status"></span></div>
<p><a href="${html(tomskSource)}" rel="noreferrer">Ver o espectrograma na fonte oficial SOS-70</a></p>
<img class="preview" src="${imagePath}" width="1080" height="1350" alt="${html(imageAlt)}">
${spectrograms ? `<p><strong>${html(spectrograms.tomsk.credit)}</strong> · Uso autorizado com atribuição. Eixo de ${html(spectrograms.tomsk.axisLabel)} · imagem antiga, horário observacional sem confirmação.<br>
<strong>BGS Norte e Leste</strong> · Arquivo de <time datetime="${html(spectrograms.bgs[0].observedDate)}">${html(spectrograms.bgs[0].observedDate.split('-').reverse().join('/'))}</time> · ${html(spectrograms.bgs[0].credit)} · Uso não comercial.<br>
<strong>NOAA/SWPC</strong> · Dados solares e geomagnéticos.</p>` : ''}
<details><summary>Horários e arquivos do cartão</summary>
<p>Raios X GOES · ${html(summarize(data.solar))} · ${html(status[data.solar.availability])}<br>
Kp NOAA · ${html(summarize(data.geomagnetica))} · ${html(status[data.geomagnetica.availability])}</p>
<small>Endereço público desta edição: ${html(canonical)}</small>
<p><a href="/cartao/${id}/og.png">Ver variante Open Graph (1200 × 630)</a></p>
</details>
<script defer src="/cartao/copy-link.js"></script></main></body></html>`;
}
