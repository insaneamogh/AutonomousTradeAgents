/**
 * `packages/ui/src/tokens.ts` is the source of truth. Everything else that
 * carries a colour mirrors it by hand, and a drifted copy renders the wrong
 * colour with no error, so each copy is checked here and fails the build:
 *
 *   - tailwind.config.js        NativeWind classes (every palette token)
 *   - src/global.css            web CSS variables: canvas, focus ring
 *   - public/index.html         browser theme-color
 *   - daybook/style.ts          must read the palette, never a literal hex
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { layout, palette } from '@app/ui/tokens';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const tailwind = require('../../tailwind.config.js') as {
  theme: { extend: { colors: Record<string, string> } };
};
const colors = tailwind.theme.extend.colors;
const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');

/** bgSurfaceElevated -> bg-surface-elevated */
const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

describe('tokens.ts <-> tailwind.config.js', () => {
  for (const mode of ['light', 'dark'] as const) {
    it(`mirrors every ${mode} palette token`, () => {
      const wrong: string[] = [];
      for (const [name, hex] of Object.entries(palette[mode])) {
        const key = mode === 'dark' ? `${kebab(name)}-dark` : kebab(name);
        const got = colors[key];
        if (got == null) wrong.push(`${key}: missing (expected ${hex})`);
        else if (got.toLowerCase() !== hex.toLowerCase()) wrong.push(`${key}: ${got} != ${hex}`);
      }
      expect(wrong).toEqual([]);
    });
  }

  it('has no colour that tokens.ts does not define', () => {
    const known = new Set<string>();
    for (const name of Object.keys(palette.light)) {
      known.add(kebab(name));
      known.add(`${kebab(name)}-dark`);
    }
    expect(Object.keys(colors).filter((key) => !known.has(key))).toEqual([]);
  });

  it('keeps the accent a fill and gives accent TEXT its own readable token', () => {
    expect(palette.light.accentText).not.toBe(palette.light.accentPrimary);
    expect(palette.light.onAccent).toBe('#FFFFFF');
  });

  it('uses warm paper in light and the quiet dark in dark', () => {
    expect(palette.light.bgCanvas).toBe('#FAF9F5');
    expect(palette.light.bgBase).toBe('#FAF9F5');
    expect(palette.dark.bgCanvas).toBe('#151517');
  });
});

describe('tokens.ts <-> web chrome', () => {
  const css = read('src/global.css');
  const block = (selector: string) =>
    new RegExp(`${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  const variable = (selector: string, name: string) =>
    new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block(selector))?.[1]?.toLowerCase();

  it('global.css variables match the palette in both themes', () => {
    expect(variable(':root', 'canvas')).toBe(palette.light.bgCanvas.toLowerCase());
    expect(variable(':root', 'focus')).toBe(palette.light.accentPrimary.toLowerCase());
    expect(variable('.dark', 'canvas')).toBe(palette.dark.bgCanvas.toLowerCase());
    expect(variable('.dark', 'focus')).toBe(palette.dark.accentPrimary.toLowerCase());
  });

  it('index.html theme-color matches the canvas', () => {
    const html = read('public/index.html');
    expect(html).toContain(`content="${palette.dark.bgCanvas}" media="(prefers-color-scheme: dark)"`);
    expect(html).toContain(`content="${palette.light.bgCanvas}" media="(prefers-color-scheme: light)"`);
  });

  it('daybook style.ts takes colour from the palette only', () => {
    const style = read('src/components/daybook/style.ts');
    expect(style).toContain("from '@app/ui/tokens'");
    expect(style.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
  });
});

describe('layout tokens', () => {
  it('has one wide breakpoint with room for the rail and a 1280px workspace', () => {
    expect(layout.wideBreakpoint).toBe(900);
    expect(layout.workspaceMaxWidth).toBe(1280);
    expect(layout.minTarget).toBeGreaterThanOrEqual(44);
  });
});
