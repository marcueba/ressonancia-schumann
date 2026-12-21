import { displayTime, domain, tomskSource } from '../../scripts/card/dados.mjs';
import { shareAlt, shareDescription, shareTitle } from '../../scripts/card/share-image.mjs';
import type { CardThumb, DailyCard } from './daily-cards';

const html = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const day = (iso: string) => iso.split('-').reverse().join('/');
const month = (iso: string) => new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
export const imageUrl = (path: string) => `/cartao/${path}`;

const shell = (title: string, head: string, body: string) => `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${html(title)}</title><meta name="robots" content="noindex, follow">
<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" type="image/svg+xml" href="/favicon.svg">
${head}
<style>
:root{color:#eef8fa;background:#08131f;font:16px/1.5 system-ui;color-scheme:dark}
*{box-sizing:border-box}body{margin:0}main{max-width:1020px;margin:auto;padding:clamp(16px,4vw,36px)}
h1{font-size:clamp(25px,5vw,42px);line-height:1.15;margin:0}h2{font-size:19px;margin:28px 0 12px}h2::first-letter{text-transform:uppercase}
p{color:#afc6d4;margin:7px 0 16px}a{color:#a5f2e7}
.actions{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:16px;align-items:center}
.actions a,.actions button{font:inherit;font-weight:600;border:1px solid #477b7d;border-radius:8px;padding:9px 14px;color:#a5f2e7;background:#102735;text-decoration:none;cursor:pointer}
.preview{display:block;width:min(100%,730px);height:auto;border:1px solid #34505f;border-radius:10px;margin-bottom:16px}
ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:14px}
li a{display:block;text-decoration:none;font-weight:600}li img{display:block;width:100%;height:auto;border:1px solid #34505f;border-radius:8px;margin-bottom:5px}
</style></head><body><main>${body}</main></body></html>`;

export function renderDailyCard(card: DailyCard) {
  const { tomsk, bgs } = card.details;
  const canonical = `https://${domain}/cartao/${card.card_date}`;
  const share = `https://${domain}${imageUrl(card.share_path)}`;
  const image = imageUrl(card.card_path);
  const title = shareTitle(card.generated_at);
  const modes = Object.entries(tomsk.frequencies).filter(([, value]) => typeof value === 'number')
    .map(([mode, value]) => `${mode.toUpperCase()} ${value!.toFixed(2).replace('.', ',')} Hz`).join(' · ');
  return shell(title, `<link rel="canonical" href="${html(canonical)}">
<meta name="description" content="${html(shareDescription)}">
<meta property="og:type" content="website"><meta property="og:title" content="${html(title)}">
<meta property="og:description" content="${html(shareDescription)}"><meta property="og:url" content="${html(canonical)}">
<meta property="og:image" content="${html(share)}"><meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${html(shareAlt)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${html(share)}">`,
  `<h1>RESSONÂNCIA SCHUMANN</h1><p>Cartão de <time datetime="${html(card.card_date)}">${html(day(card.card_date))}</time></p>
<div class="actions"><a href="${html(image)}?download=1" download="ressonancia-schumann-${html(card.card_date)}.jpg">Baixar cartão</a>
<button type="button" id="copy-link">Copiar link do cartão</button><a href="/cartoes">Cartões anteriores</a><span role="status" id="copy-status"></span></div>
<img class="preview" src="${html(image)}" width="1080" height="1350" alt="Cartão Ressonância Schumann de ${html(day(card.card_date))}, com espectrogramas de Tomsk e do BGS e dados da NOAA.">
<p><strong><a href="${html(tomskSource)}" rel="noreferrer">${html(tomsk.credit)}</a></strong> · Uso autorizado com atribuição. Espectrograma de ${html(tomsk.axisLabel)}. ${modes ? `${html(modes)}, leitura de ${html(displayTime(tomsk.observedAt))}.` : ''}<br>
<strong>BGS Norte e Leste</strong> · Imagem de ${html(day(bgs.observedDate))} · ${html(bgs.credit)} · Uso não comercial.<br>
<strong>NOAA/SWPC</strong> · Dados solares e geomagnéticos.</p>
<p><a href="/">Ver os dados de agora</a></p><script defer src="/cartao/copy-link.js"></script>`);
}

export function renderArchive(cards: CardThumb[], older: string | null) {
  const years = [...new Set(cards.map(card => card.card_date.slice(0, 4)))].sort().join(', ');
  const months = [...new Set(cards.map(card => card.card_date.slice(0, 7)))];
  return shell('Cartões anteriores | Ressonância Schumann', `<link rel="canonical" href="https://${domain}/cartoes">`,
    `<h1>Cartões anteriores</h1><p>Um cartão por dia, para baixar ou compartilhar.</p>
<div class="actions"><a href="/cartao">Cartão mais recente</a><a href="/">Página inicial</a></div>
${months.map(name => {
    const entries = cards.filter(card => card.card_date.startsWith(name));
    return `<h2>${html(month(entries[0].card_date))}</h2><ul>${entries.map(card => `<li><a href="/cartao/${html(card.card_date)}"><img loading="lazy" src="${html(imageUrl(card.thumb_path))}" width="360" height="450" alt="">${html(day(card.card_date))}</a></li>`).join('')}</ul>`;
  }).join('')}
${older ? `<p class="actions" style="margin-top:22px"><a href="/cartoes?antes=${html(older)}">Ver mais antigos</a></p>` : ''}
<p style="margin-top:28px">Espectrogramas: <strong>Tomsk State University, SOS-70</strong> · <strong>British Geological Survey © UKRI ${html(years)}</strong> · Uso não comercial. Dados solares e geomagnéticos: <strong>NOAA/SWPC</strong>.</p>`);
}
