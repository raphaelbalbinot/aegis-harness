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
const DECK_FILES = ['index.html', 'en.html'];

describe('Apresentação Interativa Aegis (16 Slides Bilíngue Hallmark Kiln)', () => {
  it('Cenário 1: integridade estrutural de 16 tabs, 16 slides, 16 SVGs acessíveis e 6 macro-rails em PT-BR e EN', () => {
    for (const fileName of DECK_FILES) {
      const html = fs.readFileSync(path.join(PRESENTATION_DIR, fileName), 'utf8');
      const tabs = html.match(/role="tab"/g) ?? [];
      const panels = html.match(/role="tabpanel"/g) ?? [];
      const svgs = html.match(/<svg\b[^>]*role="img"[^>]*aria-label="[^"]+"/g) ?? [];
      const macroRails = html.match(/class="macro-rail"/g) ?? [];

      assert.equal(tabs.length, 16, `${fileName} deve conter exatamente 16 botões role="tab"`);
      assert.equal(panels.length, 16, `${fileName} deve conter exatamente 16 seções role="tabpanel"`);
      assert.equal(svgs.length, 16, `${fileName}: todos os 16 slides devem possuir <svg role="img" aria-label="...">`);
      assert.equal(macroRails.length, 6, `${fileName}: as 6 telas de etapa (05–10) devem exibir a trilha macro no topo`);
    }
  });

  it('Cenário 2: zero emojis como ícones e zero cores hex literais dentro dos SVGs em PT-BR e EN (GF-01, GF-02)', () => {
    for (const fileName of DECK_FILES) {
      const html = fs.readFileSync(path.join(PRESENTATION_DIR, fileName), 'utf8');
      const svgBlocks = html.match(/<svg[\s\S]*?<\/svg>/g) ?? [];

      assert.equal(svgBlocks.length, 16, `${fileName} deve conter 16 blocos SVG`);
      for (const block of svgBlocks) {
        assert.match(block, /viewBox="/, `${fileName}: cada SVG deve declarar viewBox responsivo (GF-04)`);
        assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, `${fileName}: SVGs não podem conter cores hex literais (GF-02)`);
      }
      assert.doesNotMatch(html, /[\u{1F300}-\u{1FAFF}\u{2753}]/u, `${fileName}: HTML não deve usar emojis como ícones (GF-01)`);
    }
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

  it('Cenário 4: apresentação bilíngue reflete motor unificado Node.js sem referências obsoletas ao espelho Python (BDD-06, GF-06)', () => {
    const forbidden = [
      /init-harness\.py/i,
      /audit-verify\.\{mjs,py\}/i,
      /aegis-hook-guard\.\{mjs,py\}/i,
      /Motor Dual/i,
      /Dual-Runtime/i,
    ];
    for (const fileName of DECK_FILES) {
      const html = fs.readFileSync(path.join(PRESENTATION_DIR, fileName), 'utf8');
      for (const rx of forbidden) {
        assert.doesNotMatch(html, rx, `${fileName} não deve conter referência obsoleta ${rx}`);
      }
    }
  });

  it('Cenário 5: fidelidade estrutural v2.2.0 — 82 Skills em 15 Hubs, 8 soberanas, FinOps/UI/Diagramas e zero referências aposentadas (BDD-09b)', () => {
    const retired = [/archify/i, /chrome-extensions/i, /81 Skills/i, /6 skills soberanas/i, /6 sovereign skills/i, /75 (?:skills )?upstream/i];
    const required = [/82 Skills/i, /15 Hubs/i, /ux-engineering/i, /hallmark-ui-sensor\.mjs/i, /aegis-diagram-sources/i, /aegis-commit\.mjs/i];
    for (const fileName of DECK_FILES) {
      const html = fs.readFileSync(path.join(PRESENTATION_DIR, fileName), 'utf8');
      for (const rx of retired) {
        assert.doesNotMatch(html, rx, `${fileName} não deve manter referência aposentada ${rx}`);
      }
      for (const rx of required) {
        assert.match(html, rx, `${fileName} deve refletir recurso v2.2.0 ${rx}`);
      }
    }
  });

  it('Cenário 6: fidelidade estrutural v2.4.0 — runtime core, poliglotismo, Husky v8/v9, monorepos, Goldfish multi-IDE, CI multi-OS, GitLab CI e npm (BDD-10b)', () => {
    const retired = [/review-context-signals\.mjs/i, /v2\.2\.0/i, /main\.tar\.gz/i];
    const required = [/v2\.4\.0/i, /aegis-runtime-core\.mjs/i, /aegis-gate-runner\.mjs/i, /blast-radius-polyglot/i, /goldfish-verifier\.mjs/i, /Husky v8\/v9/i, /packages\/\*/i, /npx.*aegis-engineering-harness@/i];
    for (const fileName of DECK_FILES) {
      const html = fs.readFileSync(path.join(PRESENTATION_DIR, fileName), 'utf8');
      for (const rx of retired) {
        assert.doesNotMatch(html, rx, `${fileName} não deve manter referência obsoleta ${rx}`);
      }
      for (const rx of required) {
        assert.match(html, rx, `${fileName} deve refletir recurso v2.4.0 ${rx}`);
      }
    }
  });
});
