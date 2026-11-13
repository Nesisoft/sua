import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import {
  DIRECTORY_MIN_QUERY,
  type DirectoryContractDto,
  type DirectoryUserDto,
  type UserRole,
} from '@sua/shared';
import { useApi } from '@/lib/auth';
import { IdTag } from '@/components/common';
import { messageOf } from '@/lib/errors';
import { humanize, statusVariant } from '@/lib/format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Pick a person or an arrangement by searching for them — never by typing an id.
 *
 * Several console actions are irreversible (erasing an account, refunding
 * escrow) or consequential (assigning a safeguarding case), and the UUID they
 * act on is shown nowhere an operator could copy it from. So the value here is
 * settable ONLY by choosing a result: typing changes the search, never the
 * selection, and a half-typed name can never be submitted as if it were a
 * choice. The selected row stays on screen so the operator sees who they are
 * about to act on before they confirm.
 */

/** Wait for the operator to stop typing before asking the server. */
function useDebounced<T>(value: T, ms = 250): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

interface SearchPickerProps<T> {
  label: string;
  placeholder: string;
  value: T | null;
  onChange(value: T | null): void;
  /** Distinguishes one picker's cached results from another's. */
  queryKey: readonly unknown[];
  search(q: string): Promise<T[]>;
  itemKey(item: T): string;
  renderItem(item: T): ReactNode;
  emptyText: string;
  disabled?: boolean;
}

export function SearchPicker<T>({
  label,
  placeholder,
  value,
  onChange,
  queryKey,
  search,
  itemKey,
  renderItem,
  emptyText,
  disabled,
}: SearchPickerProps<T>) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const searchable = q.length >= DIRECTORY_MIN_QUERY;

  const results = useQuery({
    queryKey: [...queryKey, q],
    queryFn: () => search(q),
    enabled: searchable && !value,
    staleTime: 30_000,
  });

  if (value) {
    return (
      <div className="space-y-1.5">
        <Label>{label}</Label>
        <div className="flex items-start justify-between gap-2 rounded-md border border-input bg-muted/40 px-3 py-2">
          <div className="min-w-0 text-sm">{renderItem(value)}</div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => {
              onChange(null);
              // Straight back to the search, so changing a choice is one step.
              setTimeout(() => inputRef.current?.focus(), 0);
            }}
          >
            <X className="size-4" /> Change
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={id}
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={placeholder}
          autoComplete="off"
          disabled={disabled}
          className="pl-9"
        />
      </div>
      {!searchable ? (
        <p className="text-xs text-muted-foreground">
          Type at least {DIRECTORY_MIN_QUERY} letters of a name, or 3 digits of a phone number.
        </p>
      ) : results.isLoading ? (
        <p className="text-xs text-muted-foreground">Searching…</p>
      ) : results.isError ? (
        <p className="text-xs text-destructive">Search failed — {messageOf(results.error)}</p>
      ) : (
        <div className="max-h-56 overflow-y-auto rounded-md border border-input">
          {(results.data ?? []).length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">{emptyText}</p>
          ) : (
            (results.data ?? []).map((item) => (
              <button
                key={itemKey(item)}
                type="button"
                onClick={() => {
                  onChange(item);
                  setText('');
                }}
                className="block w-full border-b border-input px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted"
              >
                {renderItem(item)}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

// --- people -------------------------------------------------------------------

/** How a person reads in a sentence: their name, or their number if they have none. */
export function personLabel(u: Pick<DirectoryUserDto, 'fullName' | 'phoneE164'>): string {
  return u.fullName?.trim() || u.phoneE164 || 'Unnamed';
}

export function PersonRow({ user }: { user: DirectoryUserDto }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-medium">{user.fullName?.trim() || 'Unnamed'}</span>
      <Badge variant="secondary" className="capitalize">
        {humanize(user.role)}
      </Badge>
      {user.status !== 'active' && <Badge variant={statusVariant(user.status)}>{humanize(user.status)}</Badge>}
      <span className="text-xs text-muted-foreground">{user.phoneE164 ?? 'no phone'}</span>
    </span>
  );
}

export function UserPicker({
  label = 'Person',
  placeholder = 'Search by name or phone',
  roles,
  value,
  onChange,
  disabled,
}: {
  label?: string;
  placeholder?: string;
  /** Only offer these roles — e.g. staff when assigning a case. */
  roles?: readonly UserRole[];
  value: DirectoryUserDto | null;
  onChange(value: DirectoryUserDto | null): void;
  disabled?: boolean;
}) {
  const api = useApi();
  return (
    <SearchPicker<DirectoryUserDto>
      label={label}
      placeholder={placeholder}
      value={value}
      onChange={onChange}
      queryKey={['admin', 'directory', 'users', roles?.join(',') ?? '']}
      search={(q) => api.searchUsers(q, roles)}
      itemKey={(u) => u.id}
      renderItem={(u) => <PersonRow user={u} />}
      emptyText="Nobody matches. Check the spelling, or try their phone number."
      disabled={disabled}
    />
  );
}

// --- arrangements -----------------------------------------------------------

/**
 * `YYYY-MM-DD` as a day, parsed by hand: `new Date('2026-11-01')` is UTC midnight
 * and renders as the previous day anywhere behind UTC.
 */
function dayLabel(iso: string | null): string | null {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  if (!m) return null;
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : null;
}

/** An arrangement in a sentence: who it is between. A contract has no name of its own. */
export function contractLabel(c: Pick<DirectoryContractDto, 'parentName' | 'teacherName'>): string {
  return `${c.parentName?.trim() || 'Unnamed parent'} with ${c.teacherName?.trim() || 'unnamed tutor'}`;
}

export function ContractRow({ contract }: { contract: DirectoryContractDto }) {
  const started = dayLabel(contract.startDate);
  return (
    <span className="block">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium">{contractLabel(contract)}</span>
        <Badge variant={statusVariant(contract.status)} className="capitalize">
          {humanize(contract.status)}
        </Badge>
        {!contract.confirmed && <Badge variant="outline">Not confirmed</Badge>}
      </span>
      <span className="mt-0.5 block text-xs text-muted-foreground">
        {contract.wardNames.length ? `For ${contract.wardNames.join(', ')}` : 'No child recorded'}
        {started ? ` · from ${started}` : ''}
      </span>
    </span>
  );
}

export function ContractPicker({
  label = 'Arrangement',
  placeholder = 'Search by parent, tutor or child — name or phone',
  value,
  onChange,
  disabled,
}: {
  label?: string;
  placeholder?: string;
  value: DirectoryContractDto | null;
  onChange(value: DirectoryContractDto | null): void;
  disabled?: boolean;
}) {
  const api = useApi();
  return (
    <SearchPicker<DirectoryContractDto>
      label={label}
      placeholder={placeholder}
      value={value}
      onChange={onChange}
      queryKey={['admin', 'directory', 'contracts']}
      search={(q) => api.searchContracts(q)}
      itemKey={(c) => c.id}
      renderItem={(c) => <ContractRow contract={c} />}
      emptyText="No arrangement matches. Try the parent's, the tutor's or the child's name."
      disabled={disabled}
    />
  );
}

/**
 * Resolve a contract id that arrived in a link (e.g. `?contractId=` from a
 * dispute) into the row the picker shows, so the operator sees who the
 * arrangement is between rather than a UUID. `undefined` while it loads, `null`
 * if the id matches nothing.
 */
export function useContractById(contractId: string | null | undefined): DirectoryContractDto | null | undefined {
  const api = useApi();
  const q = useQuery({
    queryKey: ['admin', 'directory', 'contracts', 'by-id', contractId],
    queryFn: async () => (await api.searchContracts(contractId as string)).find((c) => c.id === contractId) ?? null,
    enabled: !!contractId,
    staleTime: 60_000,
  });
  if (!contractId) return null;
  return q.isSuccess ? q.data : q.isError ? null : undefined;
}

// --- names for ids the API hands back bare ----------------------------------

/**
 * The person behind an id. `undefined` while it loads, `null` if the directory
 * cannot name them (the System Sentinel, or an account that has been erased).
 */
export function useUserById(userId: string | null | undefined): DirectoryUserDto | null | undefined {
  const api = useApi();
  const q = useQuery({
    queryKey: ['admin', 'directory', 'users', 'by-id', userId],
    queryFn: async () => (await api.searchUsers(userId as string)).find((u) => u.id === userId) ?? null,
    enabled: !!userId,
    staleTime: 60_000,
  });
  if (!userId) return null;
  return q.isSuccess ? q.data : q.isError ? null : undefined;
}

/** A person's name where the API returned only their id; the short id if they cannot be named. */
export function UserName({ id }: { id: string | null | undefined }) {
  const user = useUserById(id);
  if (!id) return <span className="text-muted-foreground">—</span>;
  return user ? (
    <span title={id}>
      {personLabel(user)} <span className="text-xs capitalize text-muted-foreground">({humanize(user.role)})</span>
    </span>
  ) : (
    <IdTag id={id} />
  );
}

/** An arrangement's parties where the API returned only its id. */
export function ContractName({ id }: { id: string | null | undefined }) {
  const contract = useContractById(id);
  if (!id) return <span className="text-muted-foreground">—</span>;
  return contract ? <span title={id}>{contractLabel(contract)}</span> : <IdTag id={id} />;
}

