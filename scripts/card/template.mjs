import { domain, displayTime, tomskSource } from './dados.mjs';
import { shareAlt, shareDescription, shareTitle } from './share-image.mjs';

const html = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
const heading = 'RESSONÂNCIA SCHUMANN';
const subtitle = 'Monitoramento Diário da Terra';
const status = {
  available: 'Dados recentes', partial: 'Dados parciais', stale: 'Dados antigos',
};
function scientific(value) {
  const [coefficient, exponent] = value.toExponential(2).split('e');
  const superscript = '⁰¹²³⁴⁵⁶⁷⁸⁹';
  const formattedExponent = String(Number(exponent)).replace(/\d/g, n => superscript[n]).replace('-', '⁻');
  return `${coefficient.replace('.', ',')} × 10${formattedExponent} W/m²`;
}

function metric({ id, heading, data, product, value, context }) {
  const stale = data.availability === 'stale';
  const clock = `${stale ? 'Última observação' : 'Observação'}<time datetime="${html(data.observedAt)}">${html(displayTime(data.observedAt))}</time>`;
  return `<section class="metric" data-metric="${id}" data-state="${data.availability}">
    <h2>${heading}</h2>
    <p class="product">${html(product)}</p>
    <div class="reading"><div>
      <p class="value">${html(value)}</p>
      <p class="context">${html(context)}</p>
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

const hertz = value => `${value.toFixed(2).replace('.', ',')} Hz`;
const modeList = frequencies => Object.entries(frequencies).map(([mode, value]) => [mode.toUpperCase(), hertz(value)]);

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
    <figure class="tomsk">
      <figcaption><strong>${html(tomsk.credit)}</strong><span>${html(tomsk.axisLabel)}</span></figcaption>
      <img src="${html(tomsk.src)}" data-original="${html(tomsk.sha256)}" alt="Espectrograma de Tomsk, SOS-70, de ${html(tomsk.axisLabel)}">
      <p class="modes">${modeList(tomsk.frequencies).map(([mode, value]) => `<span><b>${mode}</b> ${html(value)}</span>`).join('')}
        <time datetime="${html(tomsk.observedAt)}">Leitura: ${html(displayTime(tomsk.observedAt))}</time></p>
    </figure>
    <section class="bgs" aria-label="Espectrogramas de Eskdalemuir">
      <div class="bgs-grid">${channels}</div>
      <p class="bgs-credit">${html(bgs[0].credit)} · Uso não comercial</p>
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
  // What has no verified value leaves the card.
  ].filter(item => item.data.availability !== 'unavailable');
  const editionLabel = localPreview ? 'PRÉVIA LOCAL · NÃO REDISTRIBUIR' : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${heading} · ${subtitle}</title><style>${css}</style></head>
  <body><main class="poster" data-format="${format}"${spectrograms ? ' data-spectrograms data-tomsk="image"' : ''}>
    <header class="masthead"><h1><span>RESSONÂNCIA</span> <span>SCHUMANN</span></h1><p class="subtitle">${subtitle}</p>
      <p class="generated">Gerado em ${html(displayTime(generatedAt))}${editionLabel ? `<strong class="edition-label">${editionLabel}</strong>` : ''}</p></header>
    ${spectrograms ? renderSpectrograms(spectrograms) : ''}
    ${view.length ? `<div class="metrics">${view.map(metric).join('')}</div>` : ''}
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
  const readings = [['Raios X GOES', data.solar], ['Kp NOAA', data.geomagnetica]].filter(([, sensor]) => sensor.observedAt)
    .map(([name, sensor]) => `${name} · ${html(displayTime(sensor.observedAt))} · ${html(status[sensor.availability])}`);
  const daily = spectrograms?.tomsk.observedAt;
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${html(title)}</title>
<meta name="robots" content="noindex, follow">
<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" type="image/svg+xml" href="/favicon.svg">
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
${spectrograms ? `<p><strong>${html(spectrograms.tomsk.credit)}</strong> · Uso autorizado com atribuição. ${daily
  ? `Espectrograma de ${html(spectrograms.tomsk.axisLabel)}. ${html(modeList(spectrograms.tomsk.frequencies).map(mode => mode.join(' ')).join(' · '))}, leitura de <time datetime="${html(daily)}">${html(displayTime(daily))}</time>.`
  : `Eixo de ${html(spectrograms.tomsk.axisLabel)} · imagem antiga, horário observacional sem confirmação.`}<br>
<strong>BGS Norte e Leste</strong> · ${daily ? 'Imagem' : 'Arquivo'} de <time datetime="${html(spectrograms.bgs[0].observedDate)}">${html(spectrograms.bgs[0].observedDate.split('-').reverse().join('/'))}</time> · ${html(spectrograms.bgs[0].credit)} · Uso não comercial.<br>
<strong>NOAA/SWPC</strong> · Dados solares e geomagnéticos.</p>` : ''}
<details><summary>Horários e arquivos do cartão</summary>
<p>${readings.join('<br>')}</p>
<small>Endereço público desta edição: ${html(canonical)}</small>
<p><a href="/cartao/${id}/og.png">Ver variante Open Graph (1200 × 630)</a></p>
</details>
<script defer src="/cartao/copy-link.js"></script></main></body></html>`;
}
