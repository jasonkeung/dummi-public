import { CHARACTERS, SCENERY } from '../art/manifest';

function Artwork({ artwork, portrait = false }) {
  return (
    <figure className="min-w-0">
      <img
        className="block w-full rounded-xl border border-border object-cover"
        src={artwork.src}
        alt={artwork.sublabel}
        width={portrait ? 880 : 1168}
        height={portrait ? 1168 : 880}
        loading="lazy"
        decoding="async"
      />
      <figcaption className="mt-2 text-sm font-bold">{artwork.label}</figcaption>
    </figure>
  );
}

export function ArtGallery() {
  return (
    <section id="art" aria-labelledby="art-title" className="gallery-section border-t border-border py-12 md:py-16">
      <h2 id="art-title" className="gallery-heading">Artwork</h2>
      <p className="mt-2 text-base text-muted-foreground">Farm scenes and characters that inform the palette.</p>
      <div className="mt-6 grid grid-cols-2 gap-x-4 gap-y-5 md:grid-cols-3 md:gap-6">
        {SCENERY.map((artwork) => <Artwork key={artwork.key} artwork={artwork} />)}
      </div>
      <div className="mt-8 grid max-w-xl grid-cols-2 gap-4 md:gap-6">
        {CHARACTERS.filter(({ src }) => src).map((artwork) => <Artwork key={artwork.key} artwork={artwork} portrait />)}
      </div>
    </section>
  );
}
