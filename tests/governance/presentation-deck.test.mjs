// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PRESENTATION_DIR = path.join(REPO_ROOT, 'docs', 'presentation');

describe('Apresentação Interativa Aegis (12 Slides Hallmark Kiln)', () => {
  it('Cenário 1: integridade estrutural de 12 tabs, 12 slides, 12 SVGs acessíveis e 6 macro-rails', () => {
    const html = fs.readFileSync(path.join(PRESENTATION_DIR, 'index.html'), 'utf8');
    const tabs = html.match(/role="tab"/g) ?? [];
    const panels = html.match(/role="tabpanel"/g) ?? [];
    const svgs = html.match(/<svg\b[^>]*role="img"[^>]*aria-label="[^"]+"/g) ?? [];
    const macroRails = html.match(/class="macro-rail"/g) ?? [];

    assert.equal(tabs.length, 12, 'Deve conter exatamente 12 botões role="tab"');
    assert.equal(panels.length, 12, 'Deve conter exatamente 12 seções role="tabpanel"');
    assert.equal(svgs.length, 12, 'Todos os 12 slides devem possuir <svg role="img" aria-label="...">');
    assert.equal(macroRails.length, 6, 'As 6 telas de etapa (04–09) devem exibir a trilha macro no topo');
  });

  it('Cenário 2: zero emojis como ícones e zero cores hex literais dentro dos SVGs (GF-01, GF-02)', () => {
    const html = fs.readFileSync(path.join(PRESENTATION_DIR, 'index.html'), 'utf8');
    const svgBlocks = html.match(/<svg[\s\S]*?<\/svg>/g) ?? [];

    assert.equal(svgBlocks.length, 12);
    for (const block of svgBlocks) {
      assert.match(block, /viewBox="/, 'Cada SVG deve declarar viewBox responsivo (GF-04)');
      assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, 'SVGs não podem conter cores hex literais (GF-02)');
    }
    assert.doesNotMatch(html, /[\u{1F300}-\u{1FAFF}\u{2753}]/u, 'HTML não deve usar emojis como ícones (GF-01)');
  });

  it('Cenário 3: stylesheet possui stamp Hallmark, tokens Kiln e alternância bisque', () => {
    const css = fs.readFileSync(path.join(PRESENTATION_DIR, 'style.css'), 'utf8');
    assert.match(css, /^\/\* Hallmark ·/, 'Linha 1 do style.css deve conter o stamp Hallmark');
    assert.match(css, /@import url\("\.\/tokens\.css"\);/);
    assert.match(css, /@import url\("\.\/base\.css"\);/);
    assert.match(css, /\[data-mode="bisque"\]/);
    assert.ok(fs.existsSync(path.join(PRESENTATION_DIR, 'tokens.css')));
    assert.ok(fs.existsSync(path.join(PRESENTATION_DIR, 'base.css')));
  });
});
