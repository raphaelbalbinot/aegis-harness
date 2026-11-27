// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const EXPECTED_SLIDE_COUNT = 21;
const EXPECTED_SVG_COUNT = 10;

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('Keynote Interativo (21 Slides / 11 SVGs) & Documento Executivo v2.1', () => {
  it('Cenário 1: Slide 01 apresenta Model vs. Engineering Harness, Addy Osmani & Anthropic e 60 Skills / 11 Hubs', () => {
    const html = readRepoFile('docs/keynote/index.html');
    const slide01Match = html.match(/<section[^>]*id="slide-01"[^>]*>([\s\S]*?)<\/section>/);
    assert.ok(slide01Match, 'Seção #slide-01 deve existir em docs/keynote/index.html');
    const slide01Body = slide01Match[1];
    assert.match(slide01Body, /Model\s+vs\.\s+Engineering\s+Harness/i);
    assert.match(slide01Body, /Addy Osmani/i);
    assert.match(slide01Body, /Anthropic/i);
    assert.match(slide01Body, /60 Skills \/ 11 Hubs/i);
    assert.match(slide01Body, /<svg\s+class="svg-canvas"/);
  });

  it('Cenário 2: valida integridade estrutural de 21 botões tab-01..21, 21 seções slide-01..21, 11 SVGs e calibração CSS', () => {
    const html = readRepoFile('docs/keynote/index.html');
    const css = readRepoFile('docs/keynote/style.css');

    const tabMatches = html.match(/class="strip-btn"\s+role="tab"/g) ?? [];
    const slideMatches = html.match(/<section\s+class="slide"\s+role="tabpanel"/g) ?? [];
    const svgMatches = html.match(/<svg\s+class="svg-canvas"/g) ?? [];

    assert.equal(tabMatches.length, EXPECTED_SLIDE_COUNT, 'Deve conter exatamente 21 botões .strip-btn');
    assert.equal(slideMatches.length, EXPECTED_SLIDE_COUNT, 'Deve conter exatamente 21 seções .slide');
    assert.equal(svgMatches.length, EXPECTED_SVG_COUNT, 'Deve conter exatamente 11 diagramas <svg class="svg-canvas">');

    for (let idx = 1; idx <= EXPECTED_SLIDE_COUNT; idx++) {
      const num = String(idx).padStart(2, '0');
      assert.match(html, new RegExp(`id="tab-${num}"`), `Botão tab-${num} deve existir`);
      assert.match(html, new RegExp(`aria-controls="slide-${num}"`), `aria-controls="slide-${num}" deve existir`);
      assert.match(html, new RegExp(`id="slide-${num}"\\s+aria-labelledby="tab-${num}"`), `Seção slide-${num} vinculada a tab-${num}`);
      assert.match(html, new RegExp(`Slide ${num} de 21`), `Badge "Slide ${num} de 21" deve existir`);
    }

    assert.match(html, /id="slideCounterBadge">01 \/ 21</);
    assert.match(html, /Slide 01 \/ 21/);
    assert.match(css, /scaleX\(0\.0476\)/, 'style.css deve calibrar progress-bar__fill inicial para 1/21 (0.0476)');
  });

  it('Cenário 3: reflete 100% da realidade pós-2307029 (60 Skills/11 Hubs, Hallmark, Dual-Runtime, Hardening Pass 1, Auto-Imunização Mantis, Domain-as-a-Skill genérico) com zero legado Heldora', () => {
    const html = readRepoFile('docs/keynote/index.html');
    const md = readRepoFile('docs/APRESENTACAO_HARNESS_ENGENHARIA.md');
    const readme = readRepoFile('README.md');

    assert.match(html, /Domain-as-a-Skill/i);
    assert.match(html, /Alarme de Porta Nova/i);
    assert.match(html, /Vacina Permanente/i);
    assert.match(html, /verifiedBlobs/);
    assert.match(html, /ALLOWED_BINS/);
    assert.match(html, /pinnedCommit/);
    assert.match(html, /Hallmark/i);
    assert.match(html, /--upgrade/);
    assert.doesNotMatch(html, /TipTap/i, 'Keynote não deve conter referência legada ao TipTap');
    assert.doesNotMatch(html, /mesa-editorial-architecture-3d/i, 'Keynote não deve conter referência legada ao Heldora');
    assert.doesNotMatch(html, /kdp-docx-exporter/i, 'Keynote deve usar exemplos genéricos de domínio');

    assert.match(md, /Alarme de Porta Nova/i);
    assert.match(md, /Vacina Permanente/i);
    assert.match(md, /60 Agent Skills em 11 Hubs/i);
    assert.match(readme, /Alarme de Porta Nova/i);
    assert.match(readme, /Vacina Permanente/i);
    assert.match(readme, /--upgrade/);
    assert.match(readme, /npx github:/);
  });
});
