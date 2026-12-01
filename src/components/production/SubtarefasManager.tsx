import { useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface SubtarefaProducao {
  id: string;
  tarefaId: string;
  nome: string;
  metragemPrevista: number;
  ordem: number;
}

interface SubtarefasManagerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tarefaNome: string;
  metragemTotal: number;
  subtarefas: SubtarefaProducao[];
  subtarefasEmUso: Set<string>;
  onAdicionar: (nome: string, metragemPrevista: number) => Promise<boolean>;
  onSalvar: (id: string, nome: string, metragemPrevista: number) => Promise<boolean>;
  onExcluir: (id: string) => Promise<boolean>;
}

export const SubtarefasManager = ({
  open,
  onOpenChange,
  tarefaNome,
  metragemTotal,
  subtarefas,
  subtarefasEmUso,
  onAdicionar,
  onSalvar,
  onExcluir,
}: SubtarefasManagerProps) => {
  const [nome, setNome] = useState('');
  const [metragem, setMetragem] = useState('');
  const [editando, setEditando] = useState<{ id: string; nome: string; metragem: string } | null>(null);
  const [salvando, setSalvando] = useState(false);

  const adicionar = async () => {
    const nomeLimpo = nome.trim();
    const metragemNumerica = Number(metragem.replace(',', '.'));
    if (!nomeLimpo || !Number.isFinite(metragemNumerica) || metragemNumerica <= 0) {
      return;
    }

    setSalvando(true);
    const salvo = await onAdicionar(nomeLimpo, metragemNumerica);
    setSalvando(false);
    if (salvo) {
      setNome('');
      setMetragem('');
    }
  };

  const salvarEdicao = async () => {
    if (!editando) {
      return;
    }
    const nomeLimpo = editando.nome.trim();
    const metragemNumerica = Number(editando.metragem.replace(',', '.'));
    if (!nomeLimpo || !Number.isFinite(metragemNumerica) || metragemNumerica <= 0) {
      return;
    }

    setSalvando(true);
    const salvo = await onSalvar(editando.id, nomeLimpo, metragemNumerica);
    setSalvando(false);
    if (salvo) {
      setEditando(null);
    }
  };

  const excluir = async (id: string) => {
    setSalvando(true);
    await onExcluir(id);
    setSalvando(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-lg">
        <DialogHeader>
          <DialogTitle>Subtarefas de {tarefaNome}</DialogTitle>
          <DialogDescription>
            Cada subtarefa tem uma meta própria. A metragem total da tarefa é a soma dessas metas.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-md bg-muted px-3 py-2 text-sm">
            Meta total da tarefa: <strong>{metragemTotal.toLocaleString('pt-BR')} m</strong>
          </div>

          <div className="grid gap-2 sm:grid-cols-[1fr_125px_auto]">
            <div className="space-y-1">
              <Label htmlFor="nova-subtarefa">Nome da subtarefa</Label>
              <Input
                id="nova-subtarefa"
                value={nome}
                onChange={(event) => setNome(event.target.value)}
                placeholder="Ex.: Bloco A"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="metragem-subtarefa">Meta (m)</Label>
              <Input
                id="metragem-subtarefa"
                type="text"
                inputMode="decimal"
                value={metragem}
                onChange={(event) => setMetragem(event.target.value)}
                placeholder="Ex.: 25"
              />
            </div>
            <Button className="self-end" onClick={adicionar} disabled={salvando || !nome.trim() || !metragem.trim()}>
              <Plus className="mr-1 h-4 w-4" />
              Adicionar
            </Button>
          </div>

          <div className="max-h-[45vh] space-y-2 overflow-y-auto">
            {subtarefas.length === 0 ? (
              <p className="text-sm text-muted-foreground">Ainda não há subtarefas. Cadastre a primeira acima.</p>
            ) : subtarefas.map((subtarefa, index) => (
              <div key={subtarefa.id} className="flex items-center gap-2 rounded-md border px-3 py-2">
                {editando?.id === subtarefa.id ? (
                  <>
                    <Input
                      value={editando.nome}
                      onChange={(event) => setEditando({ ...editando, nome: event.target.value })}
                      aria-label="Nome da subtarefa"
                    />
                    <Input
                      className="w-24"
                      type="text"
                      inputMode="decimal"
                      value={editando.metragem}
                      onChange={(event) => setEditando({ ...editando, metragem: event.target.value })}
                      aria-label="Meta da subtarefa em metros"
                    />
                    <Button variant="ghost" size="icon" onClick={salvarEdicao} disabled={salvando}>
                      <Check className="h-4 w-4 text-green-600" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => setEditando(null)} disabled={salvando}>
                      <X className="h-4 w-4" />
                    </Button>
                  </>
                ) : (
                  <>
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-medium">{index + 1}. {subtarefa.nome}</p>
                      <p className="text-xs text-muted-foreground">
                        Meta: {subtarefa.metragemPrevista.toLocaleString('pt-BR')} m
                        {subtarefasEmUso.has(subtarefa.id) ? ' · possui lançamentos' : ''}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setEditando({
                        id: subtarefa.id,
                        nome: subtarefa.nome,
                        metragem: String(subtarefa.metragemPrevista),
                      })}
                      disabled={salvando}
                      aria-label={`Editar ${subtarefa.nome}`}
                    >
                      <Pencil className="h-4 w-4 text-blue-500" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => void excluir(subtarefa.id)}
                      disabled={salvando || subtarefasEmUso.has(subtarefa.id)}
                      aria-label={`Excluir ${subtarefa.nome}`}
                      title={subtarefasEmUso.has(subtarefa.id) ? 'Subtarefa com lançamentos não pode ser excluída' : 'Excluir subtarefa'}
                    >
                      <Trash2 className="h-4 w-4 text-red-500" />
                    </Button>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
