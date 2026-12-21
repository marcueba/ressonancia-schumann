import { readFile } from 'node:fs/promises';

const read = file => readFile(new URL(file, import.meta.url));

/** Mulish (licença OFL em fonte/OFL.txt), embutida para o cartão sair igual em qualquer sistema. */
export const fontFace = `@font-face { font-family: "Mulish"; font-weight: 200 1000; src: url(data:font/ttf;base64,${(await read('fonte/Mulish.ttf')).toString('base64')}) format("truetype"); }\n`;
export const cardCss = fontFace + await readFile(new URL('cartao.css', import.meta.url), 'utf8');

/** Falha se a página caiu em uma fonte do sistema. */
export async function assertFont(page) {
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.size > 0 && [...document.fonts].every(font => font.status === 'loaded');
  });
  if (!loaded) throw new Error('A fonte do cartão não carregou.');
}
