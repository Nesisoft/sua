import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Eye, Search } from 'lucide-react';
import { useApi } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { EmptyState, ErrorState, IdTag, Loading, PageHeader } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function Conversations() {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const initial = params.get('contractId') ?? '';
  const [input, setInput] = useState(initial);
  const [loadedId, setLoadedId] = useState(initial);

  // Keep in sync when navigated to with a ?contractId (e.g. from a dispute).
  useEffect(() => {
    const q = params.get('contractId') ?? '';
    if (q) {
      setInput(q);
      setLoadedId(q);
    }
  }, [params]);

  const thread = useQuery({
    queryKey: ['admin', 'conversation', loadedId],
    queryFn: () => api.readConversation(loadedId),
    enabled: !!loadedId,
  });

  function load() {
    const id = input.trim();
    if (!id) return;
    setLoadedId(id);
    setParams(id ? { contractId: id } : {});
  }

  return (
    <>
      <PageHeader
        title="Conversations"
        description="Audited read-only access to a contract's masked parent↔teacher thread for dispute or safeguarding review. Opening a thread writes a conversation.read audit entry."
      />

      <Card className="mb-6">
        <CardContent className="flex flex-wrap items-end gap-2 p-5">
          <div className="flex-1 space-y-1.5" style={{ minWidth: 280 }}>
            <Label htmlFor="contractId">Contract id (UUID)</Label>
            <Input
              id="contractId"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && load()}
              placeholder="00000000-0000-0000-0000-000000000000"
            />
          </div>
          <Button disabled={!input.trim()} onClick={load}>
            <Search className="size-4" /> Load thread
          </Button>
        </CardContent>
      </Card>

      {!loadedId ? (
        <EmptyState>Enter a contract id to review its conversation.</EmptyState>
      ) : thread.isLoading ? (
        <Loading label="Loading thread…" />
      ) : thread.isError ? (
        <ErrorState>Couldn’t load this conversation (check the contract id).</ErrorState>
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
                      from <IdTag id={m.senderId} />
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
