import { Toaster as Sonner } from 'sonner';

export { toast } from 'sonner';

/** App-wide toaster, themed to the Sua palette. */
export function Toaster() {
  return (
    <Sonner
      position="bottom-right"
      toastOptions={{
        classNames: {
          toast: 'group rounded-lg border bg-card text-card-foreground shadow-lg',
          description: 'text-muted-foreground',
          actionButton: 'bg-primary text-primary-foreground',
          success: 'text-success',
          error: 'text-destructive',
        },
      }}
    />
  );
}
