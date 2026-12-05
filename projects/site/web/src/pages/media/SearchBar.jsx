import { useState } from 'react';
import { Search, X } from 'lucide-react';
import { Button } from '@jasonkeung/design-system/button';
import { Input } from '@jasonkeung/design-system/input';

export default function SearchBar({ onSearch, onClear, searching, active }) {
  const [value, setValue] = useState('');

  function submit(event) {
    event.preventDefault();
    const query = value.trim();
    if (query) onSearch(query);
  }

  function clear() {
    setValue('');
    onClear();
  }

  return (
    <form onSubmit={submit} className="flex w-full max-w-md items-center gap-2">
      <div className="relative min-w-0 flex-1">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" aria-label="Search library" placeholder="Search your library" value={value}
          onValueChange={setValue} className="pl-9" />
      </div>
      <Button type="submit" disabled={searching || !value.trim()}>Search</Button>
      {active && <Button type="button" variant="ghost" onClick={clear}><X aria-hidden="true" /> Clear</Button>}
    </form>
  );
}
