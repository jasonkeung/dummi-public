import { ArrowDown, ArrowRight } from 'lucide-react';
import { GalleryButton } from '../components/gallery-controls';
import farmhouseDusk from '../art/farmhouse-dusk.png';

export function Hero() {
  return (
    <section aria-labelledby="gallery-title" className="gallery-hero grid min-w-0 items-center gap-8 py-10 md:py-14 lg:grid-cols-[0.86fr_1.14fr] lg:gap-14 lg:py-16">
      <div className="min-w-0">
        <h1 id="gallery-title" className="gallery-title">
          Design<br />
          <span className="gallery-highlight">Field Guide</span>
        </h1>
        <p className="mt-5 max-w-[33rem] text-lg leading-relaxed text-muted-foreground md:text-xl">
          The colors, type, and components behind Jason Keung’s site. Try them in three themes and see how they work together.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2">
          <GalleryButton render={<a href="#components" />} size="lg" className="px-4">
            Explore components <ArrowDown aria-hidden="true" />
          </GalleryButton>
          <a href="#foundations" className="gallery-text-link inline-flex min-h-11 items-center gap-1.5 font-bold">
            View foundations <ArrowRight size={16} aria-hidden="true" />
          </a>
        </div>
      </div>
      <figure className="gallery-featured min-w-0 rounded-[var(--radius-xl)] border border-border bg-card p-2">
        <img
          className="block aspect-[1.63] w-full rounded-xl object-cover object-[center_52%]"
          src={farmhouseDusk}
          alt="Warm lantern light shines from a farmhouse at sunset, beside a stone path and flower beds."
          width={1168}
          height={880}
          fetchPriority="high"
        />
        <figcaption className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 px-3 py-3.5 text-sm text-muted-foreground">
          <span className="font-semibold">Farmhouse at dusk</span>
          <span aria-hidden="true" className="flex items-center gap-1.5">
            {['moss', 'clay', 'gold', 'sky'].map((color) => (
              <span key={color} className="size-2.5 rounded-full" style={{ background: `var(--accent-${color})` }} />
            ))}
          </span>
        </figcaption>
      </figure>
    </section>
  );
}
