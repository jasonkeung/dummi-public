const SURFACES = [
  { name: 'Page', token: 'background' },
  { name: 'Card', token: 'card' },
  { name: 'Muted', token: 'muted' },
  { name: 'Primary', token: 'primary' },
];

const ACCENTS = ['Moss', 'Clay', 'Sky', 'Blossom', 'Gold', 'Berry'];

const SPACING = [4, 8, 12, 16, 24, 32];

export function Foundations() {
  return (
    <section id="foundations" aria-labelledby="foundations-title" className="gallery-section border-t border-border py-12 md:py-16">
      <h2 id="foundations-title" className="gallery-heading">Foundations</h2>
      <p className="mt-2 text-base text-muted-foreground">The palette and type respond to the selected theme.</p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <article className="min-w-0 rounded-[var(--radius-xl)] border border-border bg-card p-4 sm:p-6">
          <h3 className="gallery-subheading">Color</h3>
          <p className="mt-2 text-sm text-muted-foreground">Use surface roles for structure and accents for emphasis.</p>
          <dl className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {SURFACES.map(({ name, token }) => (
              <div key={token}>
                <dt className="text-sm font-bold">{name}</dt>
                <dd className="mt-1">
                  <span aria-hidden="true" className="block h-14 rounded-lg border border-border" style={{ background: `var(--${token})` }} />
                  <code className="gallery-mono mt-2 block text-xs break-words text-muted-foreground">--{token}</code>
                </dd>
              </div>
            ))}
          </dl>
          <ul aria-label="Accent palette" className="mt-6 grid grid-cols-3 gap-3 border-t border-border pt-5 sm:grid-cols-6">
            {ACCENTS.map((name) => (
              <li key={name} className="grid justify-items-start gap-1.5 text-sm font-semibold">
                <span aria-hidden="true" className="block size-7 rounded-full border border-black/10" style={{ background: `var(--accent-${name.toLowerCase()})` }} />
                {name}
              </li>
            ))}
          </ul>
        </article>

        <article className="min-w-0 rounded-[var(--radius-xl)] border border-border bg-card p-4 sm:p-6">
          <h3 className="gallery-subheading">Typography</h3>
          <dl className="mt-5 divide-y divide-border">
            <div className="pb-3">
              <dt className="text-sm font-bold">Barlow Condensed</dt>
              <dd className="gallery-display mt-1 text-4xl sm:text-5xl">After the Rain</dd>
            </div>
            <div className="py-3">
              <dt className="text-sm font-bold">Karla</dt>
              <dd className="mt-1 text-base text-muted-foreground">A short note from the orchard after the first spring rain.</dd>
            </div>
            <div className="pt-3">
              <dt className="text-sm font-bold">DM Mono</dt>
              <dd className="gallery-mono mt-1 text-sm text-muted-foreground">Entry 014 · 4 min read</dd>
            </div>
          </dl>
        </article>
      </div>

      <div className="mt-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-4 rounded-[var(--radius-xl)] border border-border bg-card p-4 sm:p-6">
        <div>
          <h3 className="gallery-subheading">Spacing</h3>
          <p className="mt-2 text-sm text-muted-foreground">Built on a 4 px grid.</p>
        </div>
        <ul aria-label="Spacing scale in pixels" className="flex flex-wrap items-end gap-3 sm:gap-5">
          {SPACING.map((size) => (
            <li key={size} className="gallery-mono grid w-8 justify-items-center gap-2 text-xs text-muted-foreground">
              <span aria-hidden="true" className="block rounded-sm bg-muted" style={{ width: size, height: size }} />
              {size}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
