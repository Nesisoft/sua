import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Eye } from 'lucide-react';
import type { DirectoryContractDto } from '@sua/shared';
import { useApi } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader } from '@/components/common';
import { ContractPicker, useContractById } from '@/components/pickers';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export function Conversations() {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const loadedId = params.get('contractId') ?? '';
  const [selected, setSelected] = useState<DirectoryContractDto | null>(null);

  // Arrived with ?contractId= (e.g. from a dispute): show who the arrangement is
  // between rather than the UUID the link carried.
  const fromLink = useContractById(loadedId || null);
  useEffect(() => {
    if (fromLink && fromLink.id !== selected?.id) setSelected(fromLink);
    // Keyed on the link resolving only: a later pick by the operator must not be
    // undone by it, so `selected` is deliberately not a dependency.
  }, [fromLink]);

  const thread = useQuery({
    queryKey: ['admin', 'conversation', loadedId],
    queryFn: () => api.readConversation(loadedId),
    enabled: !!loadedId,
  });

  // Opening is a separate, deliberate step: it writes a conversation.read audit
  // row, and that record should mean someone chose to read THIS family's thread
  // rather than that they clicked the wrong search result.
  function open() {
    if (selected) setParams({ contractId: selected.id });
  }

  function choose(next: DirectoryContractDto | null) {
    setSelected(next);
    if (!next) setParams({});
  }

  return (
    <>
      <PageHeader
        title="Conversations"
        description="Audited read-only access to a contract's masked parent↔teacher thread for dispute or safeguarding review. Opening a thread writes a conversation.read audit entry."
      />

      <Card className="mb-6">
        <CardContent className="space-y-3 p-5">
          <ContractPicker value={selected} onChange={choose} />
          <Button disabled={!selected || selected.id === loadedId} onClick={open}>
            <Eye className="size-4" /> Open thread
          </Button>
          {loadedId && fromLink === null && !selected && (
            <p className="text-xs text-muted-foreground">
              Opened from a link to an arrangement the directory could not name.
            </p>
          )}
        </CardContent>
      </Card>

      {!loadedId ? (
        <EmptyState>Find the arrangement by the parent, the tutor or the child, then open its thread.</EmptyState>
      ) : thread.isLoading ? (
        <Loading label="Loading thread…" />
      ) : thread.isError ? (
        <ErrorState>Couldn’t load this conversation.</ErrorState>
      ) : !thread.data || thread.data.messages.length === 0 ? (
        <EmptyState>No messages in this conversation yet.</EmptyState>
      ) : (
        <Card>
          <CardContent className="space-y-3 p-5">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Badge variant="secondary" className="gap-1">
                <Eye className="size-3" /> audited read
              </Badge>
              {thread.data.messages.length} message{thread.data.messages.length === 1 ? '' : 's'} · bodies are
              PII-masked server-side
            </div>
            <ul className="space-y-3">
              {thread.data.messages.map((m) => (
                <li key={m.id} className="rounded-md border p-3">
                  <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      from{' '}
                      {/* Named from the arrangement on screen — it is between exactly
                          these two people. Anyone else (an older party, staff) keeps
                          the short id rather than a guess. */}
                      {selected?.id === loadedId && m.senderId === selected.parentId ? (
                        <span className="font-medium text-foreground">{selected.parentName ?? 'Parent'} (parent)</span>
                      ) : selected?.id === loadedId && m.senderId === selected.teacherId ? (
                        <span className="font-medium text-foreground">{selected.teacherName ?? 'Tutor'} (tutor)</span>
                      ) : (
                        <IdTag id={m.senderId} />
                      )}
                    </span>
                    <span>{dateTime(m.createdAt)}</span>
                  </div>
                  <p className="whitespace-pre-wrap text-sm">{m.body}</p>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  );
}
