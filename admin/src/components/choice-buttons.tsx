import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface Choice<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

/**
 * A short list of exclusive choices drawn as buttons. Starts with NOTHING chosen
 * when `value` is null, on purpose: where a choice decides how money is booked,
 * a pre-selected default is an answer the operator never actually gave.
 */
export function ChoiceButtons<T extends string>({
  choices,
  value,
  onChange,
  disabled,
  label,
}: {
  choices: Choice<T>[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2 sm:grid-cols-2">
      {choices.map((c) => {
        const chosen = c.value === value;
        return (
          <Button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={chosen}
            variant={chosen ? 'default' : 'outline'}
            disabled={disabled}
            onClick={() => onChange(c.value)}
            className={cn('h-auto flex-col items-start whitespace-normal py-2 text-left')}
          >
            <span className="font-medium">{c.label}</span>
            {c.hint ? (
              <span className={cn('text-xs font-normal', chosen ? 'opacity-90' : 'text-muted-foreground')}>
                {c.hint}
              </span>
            ) : null}
          </Button>
        );
      })}
    </div>
  );
}
