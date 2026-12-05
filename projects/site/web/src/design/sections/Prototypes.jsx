import { useRef, useState } from 'react';
import { BookOpen, Search } from 'lucide-react';
import { Field, FieldLabel } from '@jasonkeung/design-system/field';
import { Button } from '@jasonkeung/design-system/button';
import { Input } from '@jasonkeung/design-system/input';
import { Card, CardContent } from '@jasonkeung/design-system/card';

const FIELD_NOTES = [
  { title: 'After the rain', category: 'Orchard', description: 'Check the young trees and clear the path beside the fence.', minutes: 4 },
  { title: 'The first cold morning', category: 'Garden', description: 'Move the tender seedlings inside before the next frost.', minutes: 3 },
  { title: 'By the old windmill', category: 'Walks', description: 'Follow the ridge trail to see where the valley opens up.', minutes: 6 },
];

const formatNumber = new Intl.NumberFormat();

export function Prototypes() {
  const searchRef = useRef(null);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const notes = FIELD_NOTES.filter(({ title, category, description }) =>
    [title, category, description].some((text) => text.toLowerCase().includes(query)),
  );

  function clearSearch() {
    setSearch('');
    searchRef.current.focus();
  }

  return (
    <section id="prototypes" aria-labelledby="patterns-title" className="gallery-section border-t border-border py-12 md:py-16">
      <h2 id="patterns-title" className="gallery-heading">Patterns</h2>
      <p className="mt-2 text-base text-muted-foreground">A searchable journal puts the controls, layout, and empty state together.</p>
      <Card className="mt-6 gap-0 border-border py-0 shadow-none">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border p-4 sm:p-6">
          <div>
            <BookOpen size={21} className="gallery-highlight mb-3" aria-hidden="true" />
            <h3 className="gallery-subheading">Fieldnotes</h3>
          </div>
          <Field name="query" className="grid w-full gap-2 sm:w-65">
            <FieldLabel className="text-sm font-semibold">Search notes</FieldLabel>
            <div className="relative">
              <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                ref={searchRef}
                type="search"
                value={search}
                onValueChange={setSearch}
                placeholder="Orchard, garden…"
                className="pl-9"
              />
            </div>
          </Field>
        </div>
        <CardContent className="p-4 sm:p-6">
          <p role="status" className="mb-3 text-sm text-muted-foreground">
            {formatNumber.format(notes.length)} {notes.length === 1 ? 'note' : 'notes'}
          </p>
          {notes.length ? (
            <ul className="divide-y divide-border">
              {notes.map(({ title, category, description, minutes }) => (
                <li key={title} className="grid min-w-0 gap-1 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-5">
                  <div className="min-w-0">
                    <h4 className="break-words text-base font-bold">{title}</h4>
                    <p className="mt-0.5 break-words text-sm text-muted-foreground">{description}</p>
                  </div>
                  <p className="gallery-mono text-xs text-muted-foreground">
                    {category} · {formatNumber.format(minutes)} min
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <div className="rounded-xl border border-dashed border-input p-5">
              <h4 className="font-bold">No notes match your search</h4>
              <p className="mt-1 text-sm text-muted-foreground">Try a title or category, or clear your search to see all notes.</p>
              <Button variant="outline" className="mt-4 border-input" onClick={clearSearch}>Clear search</Button>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
