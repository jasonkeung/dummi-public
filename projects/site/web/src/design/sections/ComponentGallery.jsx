import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bookmark, Check, Mail, Trash2 } from 'lucide-react';
import { useWebMCP } from 'use-webmcp-tool';
import {
  AlertDialog, AlertDialogCancel, AlertDialogClose, AlertDialogContent, AlertDialogFooter,
  AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger,
} from '@jasonkeung/design-system/alert-dialog';
import { Checkbox } from '@jasonkeung/design-system/checkbox';
import { Field, FieldDescription, FieldError, FieldLabel } from '@jasonkeung/design-system/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@jasonkeung/design-system/select';
import { Tabs, TabsList, TabsContent, TabsTrigger } from '@jasonkeung/design-system/tabs';
import { createToaster, Toaster } from '@jasonkeung/design-system/toast';
import { Toggle } from '@jasonkeung/design-system/toggle';
import { Card, CardContent } from '@jasonkeung/design-system/card';
import { Button } from '@jasonkeung/design-system/button';
import { Input } from '@jasonkeung/design-system/input';

function CoreDemo() {
  const [saved, setSaved] = useState(false);

  return (
    <div className="grid min-w-0 gap-7 xl:grid-cols-[1fr_0.95fr] xl:gap-8">
      <div>
        <h4 className="text-sm font-bold">Buttons</h4>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button onClick={() => setSaved(true)}>Save draft <ArrowRight aria-hidden="true" /></Button>
          <Button variant="outline" className="border-input" onClick={() => setSaved(false)}>Reset</Button>
          <Toggle
            aria-label="Bookmark draft"
            className="group"
          >
            <Bookmark className="group-data-pressed:fill-current" aria-hidden="true" />
          </Toggle>
        </div>
        <p role="status" className="mt-3 min-h-5 text-sm text-muted-foreground">{saved ? 'Draft saved for this demo.' : 'The draft has unsaved changes.'}</p>
      </div>
      <div>
        <h4 className="text-sm font-bold">Card and status</h4>
        <Card className="mt-3 gap-0 border-border py-4 shadow-none">
          <CardContent className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4">
            <div>
              <p className="font-bold">Notes from the orchard</p>
              <p className="text-sm text-muted-foreground">Field journal</p>
            </div>
            <span className="gallery-highlight inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-sm font-semibold">
              <Check size={14} aria-hidden="true" /> Ready
            </span>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function FormsDemo({ container }) {
  const nameRef = useRef(null);
  const emailRef = useRef(null);
  const [errors, setErrors] = useState({});
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (errors.name) nameRef.current.focus();
    else if (errors.email) emailRef.current.focus();
  }, [errors]);

  function submitPreferences(event) {
    event.preventDefault();
    const name = nameRef.current;
    const email = emailRef.current;
    const nameError = name.value.trim() ? '' : 'Enter your display name.';
    const emailError = email.validity.valid ? '' : 'Enter an email address like sam@example.com.';
    setErrors({ name: nameError, email: emailError });
    setSaved(!nameError && !emailError);
  }

  return (
    <form noValidate onSubmit={submitPreferences} className="grid max-w-xl min-w-0 gap-4">
      <Field name="name" invalid={!!errors.name} data-agent-secret className="grid gap-2">
        <FieldLabel className="text-sm font-semibold">Display name</FieldLabel>
        <Input ref={nameRef} autoComplete="name" required defaultValue="Sam Rivera" onValueChange={() => setSaved(false)} />
        {errors.name && <FieldError match className="gallery-error text-sm">{errors.name}</FieldError>}
      </Field>
      <Field name="email" invalid={!!errors.email} data-agent-secret className="grid gap-2">
        <FieldLabel className="text-sm font-semibold">Email address</FieldLabel>
        <Input ref={emailRef} type="email" autoComplete="email" spellCheck={false} required defaultValue="sam@" onValueChange={() => setSaved(false)} />
        {errors.email ? (
          <FieldError match className="gallery-error text-sm">{errors.email}</FieldError>
        ) : (
          <FieldDescription className="text-sm text-muted-foreground">Try saving with the sample address to see inline validation.</FieldDescription>
        )}
      </Field>
      <div className="grid items-start gap-2 sm:grid-cols-2">
        <Field name="digest" className="grid gap-2">
          <FieldLabel className="text-sm font-semibold">Digest frequency</FieldLabel>
          <Select container={container} defaultValue="weekly" onValueChange={() => setSaved(false)} items={[{ value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }]}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="weekly">Weekly</SelectItem>
              <SelectItem value="monthly">Monthly</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field name="reminders" className="flex min-h-11 items-center gap-2.5 sm:self-end">
          <Checkbox defaultChecked onCheckedChange={() => setSaved(false)} />
          <FieldLabel className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Email me reminders</FieldLabel>
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button type="submit"><Mail aria-hidden="true" /> Save preferences</Button>
        <p role="status" className="gallery-highlight text-sm font-semibold">{saved ? 'Preferences saved for this demo.' : ''}</p>
      </div>
    </form>
  );
}

function FeedbackDemo({ toaster, container }) {
  const triggerRef = useRef(null);
  const [hasDraft, setHasDraft] = useState(true);

  function restoreDraft() {
    setHasDraft(true);
    triggerRef.current?.focus();
  }

  function removeDraft() {
    setHasDraft(false);
    toaster('Draft moved to trash', { action: { label: 'Undo', onAction: restoreDraft } });
  }

  return (
    <div className="grid max-w-lg gap-4">
      <Card className="gap-0 border-border py-4 shadow-none">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 px-4">
          <div>
            <p className="font-bold">Orchard field note</p>
            <p className="text-sm text-muted-foreground">{hasDraft ? 'Unpublished draft' : 'In the trash'}</p>
          </div>
          <AlertDialog container={container} onOpenChange={(open, details) => {
            if (open && !hasDraft) {
              details.cancel();
              restoreDraft();
            }
          }}>
            <AlertDialogTrigger ref={triggerRef} render={<Button variant="outline" />}>
              <Trash2 aria-hidden="true" /> {hasDraft ? 'Delete draft' : 'Restore draft'}
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogTitle className="gallery-subheading">Delete this draft?</AlertDialogTitle>
              <AlertDialogDescription className="text-muted-foreground">
                The orchard field note will move to the trash. You can undo this from the confirmation message.
              </AlertDialogDescription>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogClose
                  variant="destructive"
                  value="confirm"
                  action={removeDraft}
                  data-agent-confirm="Move the demo draft to the trash."
                >
                  Move to trash
                </AlertDialogClose>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
      </Card>
      <Button variant="secondary" className="w-fit" onClick={() => toaster('Sample notification delivered', { type: 'success' })}>
        Show a toast
      </Button>
    </div>
  );
}

function NavigationDemo() {
  return (
    <Tabs defaultValue="notes">
      <TabsList aria-label="Field journal views">
        <TabsTrigger value="notes">Notes</TabsTrigger>
        <TabsTrigger value="activity">Activity</TabsTrigger>
      </TabsList>
      <TabsContent value="notes" className="mt-4 rounded-lg border border-border bg-card p-4">
        <p className="font-bold">Orchard field note</p>
        <p className="mt-1 text-sm text-muted-foreground">Check the young trees after the next rain.</p>
      </TabsContent>
      <TabsContent value="activity" className="mt-4 rounded-lg border border-border bg-card p-4">
        <p className="font-bold">No recent activity</p>
        <p className="mt-1 text-sm text-muted-foreground">Changes to the journal will show up here.</p>
      </TabsContent>
    </Tabs>
  );
}

const CATEGORIES = [
  { value: 'core', label: 'Core', title: 'Actions and status', description: 'Compare button emphasis, an icon toggle, and a labeled status.', render: CoreDemo, components: ['Button', 'Toggle', 'Card'] },
  { value: 'forms', label: 'Forms', title: 'Email preferences', description: 'Try saving, then correct the highlighted field.', render: FormsDemo, components: ['Field', 'Input', 'Select', 'Checkbox'] },
  { value: 'feedback', label: 'Feedback', title: 'Confirm and undo', description: 'Open the confirmation dialog, or trigger a toast on its own.', render: FeedbackDemo, components: ['AlertDialog', 'Toast'] },
  { value: 'navigation', label: 'Navigation', title: 'Journal views', description: 'Use the arrow keys to move between tabs and Tab to enter the panel.', render: NavigationDemo, components: ['Tabs'] },
];

const catalogTool = {
  name: 'list_design_components',
  description: 'List public component examples in the Jason Keung design system by category.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
  execute: () => ({
    url: new URL('#components', window.location.href).href,
    categories: CATEGORIES.map(({ label, components }) => ({ label, components })),
  }),
};

export function ComponentGallery() {
  const [container, setContainer] = useState(null);
  const [toaster] = useState(() => createToaster());
  useWebMCP(catalogTool);

  useEffect(() => () => toaster.dismiss(), [toaster]);

  return (
    <section ref={setContainer} id="components" aria-labelledby="components-title" className="gallery-section border-t border-border pb-12 pt-8 md:pb-16 md:pt-10">
      <h2 id="components-title" className="gallery-heading">Components</h2>
      <p className="mt-2 text-base text-muted-foreground">Try Vercel UI SDK controls in the same themes the site uses.</p>
      <Tabs defaultValue="core" className="mt-5 gap-0 rounded-[var(--radius-xl)] border border-border bg-card md:mt-6">
        <TabsList aria-label="Component categories" className="grid w-full grid-cols-4 gap-0 rounded-none rounded-t-[var(--radius-xl)] border-b border-border bg-card p-1.5 sm:flex sm:justify-start sm:gap-3 sm:px-4 sm:py-2">
          {CATEGORIES.map(({ value, label }) => (
            <TabsTrigger key={value} value={value} className="min-h-11 min-w-0 rounded-lg px-1.5 text-xs font-bold data-selected:bg-muted data-selected:shadow-none min-[360px]:text-sm sm:px-4">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {CATEGORIES.map(({ value, title, description, render: Demo }) => (
          <TabsContent key={value} value={value} keepMounted className="min-w-0 rounded-b-[var(--radius-xl)] bg-background p-4 sm:p-6">
            <div className="grid min-w-0 gap-6 md:grid-cols-[minmax(10rem,0.26fr)_minmax(0,0.74fr)] lg:gap-10">
              <div className="min-w-0">
                <h3 className="gallery-subheading">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>
              </div>
              <Demo toaster={toaster} container={container} />
            </div>
          </TabsContent>
        ))}
      </Tabs>
      {container && <Toaster toaster={toaster} container={container} aria-label="Gallery notifications" maxVisible={1} side="bottom" align="end" />}
    </section>
  );
}
