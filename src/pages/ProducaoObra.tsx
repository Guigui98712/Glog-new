import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Calendar from 'react-calendar';
import 'react-calendar/dist/Calendar.css';
import { formatCurrency } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ArrowLeft, Plus, Trash2, Users, ClipboardList, ChevronLeft, ChevronRight, Pencil, Check, X, FileSpreadsheet, ArrowUp, ArrowDown, FileText, RefreshCw, Archive, RotateCcw, MoreHorizontal, CalendarDays, List } from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';
import {
  endOfMonth,
  format,
  isAfter,
  isSameMonth,
  parseISO,
  startOfDay,
  startOfMonth,
  addMonths,
  subMonths,
} from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { supabase } from '@/lib/supabase';
import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';

interface Pedreiro {
  id: string;
  nome: string;
  ativo: boolean;
}

interface Tarefa {
  id: string;
  nome: string;
  valor: number;
  ordem: number;
}

interface ProducaoRegistro {
  id: string;
  data: string;
  pedreiroId: string;
  tarefaId: string;
  quantidade: number;
  quantidadeFormula?: string;
  pavimento: string;
  observacao?: string;
}

interface Feriado {
  id: string;
  data: string;
  descricao?: string;
}

interface PaginaEmpreita {
  id: string;
  nome: string;
  arquivada: boolean;
  tipo: 'empreita' | 'hidraulica' | 'eletrica';
}

const FALTA_TAG = '[FALTOU]';

const isRegistroFalta = (registro: ProducaoRegistro) => {
  return (registro.observacao || '').startsWith(FALTA_TAG);
};

const getMotivoFalta = (registro: ProducaoRegistro) => {
  const obs = registro.observacao || '';
  if (!obs.startsWith(FALTA_TAG)) {
    return obs;
  }
  return obs.replace(FALTA_TAG, '').trim();
};

const montarObservacaoFalta = (motivo: string) => {
  const texto = motivo.trim();
  return texto ? `${FALTA_TAG} ${texto}` : FALTA_TAG;
};

interface SemanaColuna {
  id: string;
  inicio: Date;
  fim: Date;
  label: string;
}

const formatQuantidade = (valor: number) => {
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(valor);
};

const normalizarDataISO = (valor?: string | null) => {
  return valor ? valor.slice(0, 10) : '';
};

const TAMANHO_PAGINA_REGISTROS = 1000;

const COLUNAS_REGISTRO_COM_FORMULA = 'id, data, pedreiro_id, tarefa_id, quantidade, quantidade_formula, pavimento, observacao, created_at';
const COLUNAS_REGISTRO_SEM_FORMULA = 'id, data, pedreiro_id, tarefa_id, quantidade, pavimento, observacao, created_at';

const erroColunaUserIdNaoExiste = (error: any) => {
  const texto = `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`.toLowerCase();
  return texto.includes('user_id') && (texto.includes('does not exist') || texto.includes('schema cache'));
};

const erroColunaNaoExiste = (error: any, coluna: string) => {
  const texto = `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`.toLowerCase();
  const colunaLower = coluna.toLowerCase();
  return texto.includes(colunaLower) && (
    texto.includes('does not exist')
    || texto.includes('schema cache')
    || texto.includes('could not find')
  );
};

const montarDetalheErro = (error: any) => {
  return [error?.message, error?.details, error?.hint].filter(Boolean).join(' | ');
};

const carregarTodosRegistrosProducao = async (obraNumero: number, comFormula: boolean, paginaId: string | null) => {
  const registros: any[] = [];
  let ultimoCreatedAt: string | null = null;

  while (true) {
    const colunas = comFormula ? COLUNAS_REGISTRO_COM_FORMULA : COLUNAS_REGISTRO_SEM_FORMULA;
    let query = supabase
      .from('producao_registros')
      .select(colunas)
      .eq('obra_id', obraNumero)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(TAMANHO_PAGINA_REGISTROS);
    query = filtrarPorPagina(query, paginaId);

    if (ultimoCreatedAt) {
      query = query.lt('created_at', ultimoCreatedAt);
    }

    const { data, error } = await query;

    if (error) {
      throw error;
    }

    const pagina = data || [];
    registros.push(...pagina);

    if (pagina.length < TAMANHO_PAGINA_REGISTROS) {
      break;
    }

    const ultimoItem = pagina[pagina.length - 1];
    if (!ultimoItem?.created_at) {
      break;
    }

    ultimoCreatedAt = ultimoItem.created_at;
  }

  return registros.sort((a, b) => {
    if (a.data !== b.data) {
      return String(a.data).localeCompare(String(b.data));
    }

    const createdAtA = String(a.created_at || '');
    const createdAtB = String(b.created_at || '');
    if (createdAtA !== createdAtB) {
      return createdAtA.localeCompare(createdAtB);
    }

    return String(a.id).localeCompare(String(b.id));
  });
};

const calcularExpressao = (expressao: string): number | null => {
  const limpa = expressao.replace(/\s+/g, '').replace(/,/g, '.');

  if (!limpa) {
    return null;
  }

  // Permite apenas numeros, operadores e parenteses.
  if (!/^[0-9+\-*/().]+$/.test(limpa)) {
    return null;
  }

  let balanceamento = 0;
  for (const ch of limpa) {
    if (ch === '(') balanceamento += 1;
    if (ch === ')') balanceamento -= 1;
    if (balanceamento < 0) return null;
  }
  if (balanceamento !== 0) {
    return null;
  }

  try {
    const resultado = Function(`"use strict"; return (${limpa});`)();
    if (typeof resultado !== 'number' || !Number.isFinite(resultado)) {
      return null;
    }
    return resultado;
  } catch {
    return null;
  }
};

const resolverQuantidade = (valorBruto: string): number | null => {
  const texto = valorBruto.trim();
  if (!texto) {
    return null;
  }

  if (texto.startsWith('=')) {
    return calcularExpressao(texto.slice(1));
  }

  const numero = Number(texto.replace(',', '.'));
  if (!Number.isFinite(numero)) {
    return null;
  }
  return numero;
};

const normalizarNomeAba = (nome: string) => {
  const limpo = nome.replace(/[\\/:*?\[\]]/g, '').trim();
  return (limpo || 'Pedreiro').slice(0, 31);
};

const ordenarTarefas = (lista: Tarefa[]) => {
  return [...lista].sort((a, b) =>
    a.ordem - b.ordem || a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true, sensitivity: 'base' })
  );
};

const ordenarTarefasAlfabeticamente = (lista: Tarefa[]) => {
  return [...lista].sort((a, b) =>
    a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true, sensitivity: 'base' })
  );
};

function filtrarPorPagina<T extends {
  eq: (column: 'pagina_id', value: string) => T;
  is: (column: 'pagina_id', value: null) => T;
}>(query: T, paginaId: string | null): T {
  return paginaId ? query.eq('pagina_id', paginaId) : query.is('pagina_id', null);
}

const montarSemanasDoMes = (mesReferencia: Date): SemanaColuna[] => {
  const inicioMes = startOfMonth(mesReferencia);
  const fimMes = endOfMonth(mesReferencia);
  const semanas: SemanaColuna[] = [];

  // Anda dia a dia, agrupando por semana ISO (seg-sex), só dentro do mês
  let cursor = new Date(inicioMes);

  while (cursor <= fimMes) {
    const diaSemana = cursor.getDay(); // 0=dom, 6=sab

    // Pula fins de semana
    if (diaSemana === 0 || diaSemana === 6) {
      cursor = new Date(cursor);
      cursor.setDate(cursor.getDate() + 1);
      continue;
    }

    // Este cursor é segunda (ou primeira 2ª-6ª do mês)
    const inicioSemanaUtil = new Date(cursor);

    // Avança até sexta-feira (5) ou fim do mês
    while (cursor <= fimMes && cursor.getDay() !== 6 && cursor.getDay() !== 0) {
      const proximo = new Date(cursor);
      proximo.setDate(proximo.getDate() + 1);
      if (proximo > fimMes || proximo.getDay() === 6 || proximo.getDay() === 0) {
        break;
      }
      cursor = proximo;
    }

    const fimSemanaUtil = new Date(cursor);

    semanas.push({
      id: format(inicioSemanaUtil, 'yyyy-MM-dd'),
      inicio: inicioSemanaUtil,
      fim: fimSemanaUtil,
      label: `${format(inicioSemanaUtil, 'dd/MM')} a ${format(fimSemanaUtil, 'dd/MM')}`,
    });

    // Pula para a próxima segunda-feira
    cursor = new Date(fimSemanaUtil);
    cursor.setDate(cursor.getDate() + 1);
    while (cursor.getDay() === 6 || cursor.getDay() === 0) {
      cursor.setDate(cursor.getDate() + 1);
    }
  }

  return semanas;
};

const ProducaoObra = () => {
  const { id: obraId, paginaId } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [obraNome, setObraNome] = useState('Obra');
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [loadingDados, setLoadingDados] = useState(true);

  const [pedreiros, setPedreiros] = useState<Pedreiro[]>([]);
  const [tarefas, setTarefas] = useState<Tarefa[]>([]);
  const [registros, setRegistros] = useState<ProducaoRegistro[]>([]);
  const [feriados, setFeriados] = useState<Feriado[]>([]);
  const [paginasEmpreita, setPaginasEmpreita] = useState<PaginaEmpreita[]>([]);

  const [showGerenciarPedreiros, setShowGerenciarPedreiros] = useState(false);
  const [showGerenciarTarefas, setShowGerenciarTarefas] = useState(false);
  const [showLancarDialog, setShowLancarDialog] = useState(false);
  const [showPaginaDialog, setShowPaginaDialog] = useState(false);
  const [showPaginasArquivadasDialog, setShowPaginasArquivadasDialog] = useState(false);
  const [paginaParaArquivar, setPaginaParaArquivar] = useState<PaginaEmpreita | null>(null);
  const [paginaEmEdicao, setPaginaEmEdicao] = useState<PaginaEmpreita | null>(null);
  const [nomePagina, setNomePagina] = useState('');
  const [salvandoPagina, setSalvandoPagina] = useState(false);

  const [novoPedreiro, setNovoPedreiro] = useState('');
  const [novaTarefa, setNovaTarefa] = useState('');
  const [novoValorTarefa, setNovoValorTarefa] = useState('');

  const [editandoPedreiro, setEditandoPedreiro] = useState<{ id: string; nome: string } | null>(null);
  const [editandoTarefa, setEditandoTarefa] = useState<{ id: string; nome: string; valor: string } | null>(null);

  const [tabelaPedreiroId, setTabelaPedreiroId] = useState<string>('all');
  const [tabelaMes, setTabelaMes] = useState<Date>(() => {
    const hoje = new Date();
    return new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  });
  const [pedreiroResumoSelecionadoId, setPedreiroResumoSelecionadoId] = useState<string>('');
  const [dataResumoSelecionada, setDataResumoSelecionada] = useState<Date | null>(null);
  const [visualizacaoResumoProducao, setVisualizacaoResumoProducao] = useState<'calendario' | 'lista'>('calendario');
  const [mesResumoAtivo, setMesResumoAtivo] = useState<Date>(() => {
    const hoje = new Date();
    return new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  });

  const [formPedreiroId, setFormPedreiroId] = useState('');
  const [formTarefaId, setFormTarefaId] = useState('');
  const [formQuantidade, setFormQuantidade] = useState('');
  const [formQuantidadeFormula, setFormQuantidadeFormula] = useState<string | null>(null);
  const [formPavimento, setFormPavimento] = useState('');
  const [formObservacao, setFormObservacao] = useState('');
  const [suportaQuantidadeFormula, setSuportaQuantidadeFormula] = useState(true);
  const [formPedreiroFaltou, setFormPedreiroFaltou] = useState(false);
  const [formEhFeriado, setFormEhFeriado] = useState(false);
  const [editandoRegistro, setEditandoRegistro] = useState<{
    id: string;
    pedreiroId: string;
    tarefaId: string;
    quantidade: string;
    pavimento: string;
    observacao: string;
    faltou: boolean;
  } | null>(null);

  const carregarDadosProducao = async () => {
    if (!obraId) {
      return;
    }

    try {
      setLoadingDados(true);
      const obraNumero = Number(obraId);

      const [paginasResp, pedreirosResp, tarefasResp] = await Promise.all([
        supabase
          .from('producao_empreita_paginas')
          .select('id, nome, arquivada, tipo')
          .eq('obra_id', obraNumero)
          .order('nome', { ascending: true }),
        filtrarPorPagina(supabase
          .from('producao_pedreiros')
          .select('id, nome, ativo')
          .eq('obra_id', obraNumero), paginaId || null)
          .order('nome', { ascending: true }),
        filtrarPorPagina(supabase
          .from('producao_tarefas')
          .select('id, nome, valor, ordem')
          .eq('obra_id', obraNumero), paginaId || null)
          .order('ordem', { ascending: true })
          .order('nome', { ascending: true }),
      ]);

      if (paginasResp.error) {
        throw paginasResp.error;
      }

      const paginasCarregadas = (paginasResp.data || []).map((pagina) => ({
        id: pagina.id,
        nome: pagina.nome,
        arquivada: Boolean(pagina.arquivada),
        tipo: pagina.tipo,
      }));
      setPaginasEmpreita(paginasCarregadas);
      if (paginaId && !paginasCarregadas.some((pagina) =>
        pagina.id === paginaId && pagina.tipo === 'empreita' && !pagina.arquivada
      )) {
        toast({
          title: 'Página de empreita indisponível',
          description: 'A página foi arquivada ou não existe nesta obra.',
          variant: 'destructive',
        });
        navigate(`/obras/${obraId}/producao`, { replace: true });
        return;
      }

      let registrosData: any[] = [];
      let suportaFormulaNoBanco = true;

      try {
        registrosData = await carregarTodosRegistrosProducao(obraNumero, true, paginaId || null);
      } catch (error: any) {
        if (!erroColunaNaoExiste(error, 'quantidade_formula')) {
          throw error;
        }

        suportaFormulaNoBanco = false;
        registrosData = await carregarTodosRegistrosProducao(obraNumero, false, paginaId || null);
      }

      if (pedreirosResp.error || tarefasResp.error) {
        throw pedreirosResp.error || tarefasResp.error;
      }

      setSuportaQuantidadeFormula(suportaFormulaNoBanco);

      // Carrega feriados separadamente para não quebrar se a tabela não existir
      const feriadosResp = await supabase
        .from('feriados_producao')
        .select('id, data, descricao')
        .eq('obra_id', obraNumero)
        .order('data', { ascending: true });

      setPedreiros(
        (pedreirosResp.data || []).map((p: any) => ({
          id: p.id,
          nome: p.nome,
          ativo: p.ativo !== false,
        }))
      );
      const tarefasCarregadas = (tarefasResp.data || []).map((t: any, idx: number) => ({
        id: t.id,
        nome: t.nome,
        valor: Number(t.valor),
        ordem: typeof t.ordem === 'number' ? t.ordem : idx + 1,
      }));
      setTarefas(ordenarTarefas(tarefasCarregadas));
      setRegistros(
        registrosData.map((r: any) => ({
          id: r.id,
          data: normalizarDataISO(r.data),
          pedreiroId: r.pedreiro_id,
          tarefaId: r.tarefa_id,
          quantidade: Number(r.quantidade),
          quantidadeFormula: r.quantidade_formula || undefined,
          pavimento: r.pavimento || '',
          observacao: r.observacao || '',
        }))
      );

      // Carrega feriados se a tabela existir
      if (!feriadosResp.error && feriadosResp.data) {
        setFeriados(
          (feriadosResp.data || []).map((f: any) => ({
            id: f.id,
            data: normalizarDataISO(f.data),
            descricao: f.descricao || '',
          }))
        );
      } else {
        setFeriados([]);
      }
    } catch (error) {
      console.error('Erro ao carregar produção:', error);
      toast({
        title: 'Erro ao carregar produção',
        description: 'Não foi possível buscar os dados no banco.',
        variant: 'destructive',
      });
    } finally {
      setLoadingDados(false);
    }
  };

  useEffect(() => {
    if (!obraId) {
      navigate('/obras');
      return;
    }

    const carregarObra = async () => {
      const { data, error } = await supabase
        .from('obras')
        .select('nome')
        .eq('id', Number(obraId))
        .single();

      if (!error && data?.nome) {
        setObraNome(data.nome);
      }
    };

    carregarObra();
  }, [obraId, navigate]);

  useEffect(() => {
    void carregarDadosProducao();

    let listenerAtivo = true;
    let ultimaAtualizacao = Date.now();
    let listenerEstadoApp: { remove: () => Promise<void> } | null = null;

    const atualizarAoRetomar = () => {
      const agora = Date.now();
      if (agora - ultimaAtualizacao < 1500) {
        return;
      }

      ultimaAtualizacao = agora;
      void carregarDadosProducao();
    };

    const atualizarQuandoVisivel = () => {
      if (document.visibilityState === 'visible') {
        atualizarAoRetomar();
      }
    };

    window.addEventListener('focus', atualizarAoRetomar);
    document.addEventListener('visibilitychange', atualizarQuandoVisivel);

    void (async () => {
      try {
        const [{ Capacitor }, { App: CapacitorApp }] = await Promise.all([
          import('@capacitor/core'),
          import('@capacitor/app'),
        ]);

        if (!listenerAtivo || !Capacitor.isNativePlatform()) {
          return;
        }

        const listener = await CapacitorApp.addListener('appStateChange', ({ isActive }) => {
          if (isActive) {
            atualizarAoRetomar();
          }
        });

        if (!listenerAtivo) {
          void listener.remove();
          return;
        }

        listenerEstadoApp = listener;
      } catch (error) {
        console.warn('Não foi possível configurar a atualização ao retomar o app:', error);
      }
    })();

    return () => {
      listenerAtivo = false;
      window.removeEventListener('focus', atualizarAoRetomar);
      document.removeEventListener('visibilitychange', atualizarQuandoVisivel);
      if (listenerEstadoApp) {
        void listenerEstadoApp.remove();
      }
    };
  }, [obraId, paginaId]);

  const pedreirosAtivos = useMemo(() => pedreiros.filter((p) => p.ativo), [pedreiros]);

  const pedreirosTabelaDisponiveis = useMemo(() => {
    const idsComProducaoNoMes = new Set(
      registros
        .filter((registro) => isSameMonth(parseISO(registro.data), tabelaMes))
        .map((registro) => registro.pedreiroId)
    );

    return pedreiros
      .filter((pedreiro) => pedreiro.ativo || idsComProducaoNoMes.has(pedreiro.id))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [pedreiros, registros, tabelaMes]);

  const pedreirosResumoDisponiveis = useMemo(() => {
    const idsComProducaoNoMes = new Set(
      registros
        .filter((registro) => isSameMonth(parseISO(registro.data), mesResumoAtivo))
        .map((registro) => registro.pedreiroId)
    );

    return pedreiros
      .filter((pedreiro) => pedreiro.ativo || idsComProducaoNoMes.has(pedreiro.id))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [pedreiros, registros, mesResumoAtivo]);

  useEffect(() => {
    if (tabelaPedreiroId === 'all') {
      return;
    }

    const selecionadoDisponivel = pedreirosTabelaDisponiveis.some((p) => p.id === tabelaPedreiroId);
    if (!selecionadoDisponivel) {
      setTabelaPedreiroId('all');
    }
  }, [tabelaPedreiroId, pedreirosTabelaDisponiveis]);

  useEffect(() => {
    if (pedreirosResumoDisponiveis.length === 0) {
      if (pedreiroResumoSelecionadoId !== '') {
        setPedreiroResumoSelecionadoId('');
      }
      return;
    }

    const selecionadoDisponivel = pedreirosResumoDisponiveis.some((p) => p.id === pedreiroResumoSelecionadoId);
    if (!selecionadoDisponivel) {
      setPedreiroResumoSelecionadoId(pedreirosResumoDisponiveis[0].id);
      setDataResumoSelecionada(null);
    }
  }, [pedreiroResumoSelecionadoId, pedreirosResumoDisponiveis]);

  const semanasDoMes = useMemo(() => montarSemanasDoMes(tabelaMes), [tabelaMes]);

  const registrosDoMes = useMemo(() => {
    return registros.filter((registro) => {
      const dataRegistro = parseISO(registro.data);
      const noMes = isSameMonth(dataRegistro, tabelaMes);
      const noFiltro = tabelaPedreiroId === 'all' ? true : registro.pedreiroId === tabelaPedreiroId;
      return noMes && noFiltro;
    });
  }, [registros, tabelaMes, tabelaPedreiroId]);

  const tarefasAlfabeticas = useMemo(
    () => ordenarTarefasAlfabeticamente(tarefas),
    [tarefas]
  );

  const resumoPorTarefa = useMemo(() => {
    return tarefasAlfabeticas.map((tarefa) => {
      const registrosDaTarefa = registrosDoMes.filter((r) => r.tarefaId === tarefa.id);
      const valoresSemana = semanasDoMes.map((semana) => {
        return registrosDaTarefa
          .filter((r) => {
            const dataRegistro = parseISO(r.data);
            return dataRegistro >= semana.inicio && dataRegistro <= semana.fim;
          })
          .reduce((acc, r) => acc + r.quantidade, 0);
      });

      const totalQuantidade = valoresSemana.reduce((acc, valor) => acc + valor, 0);
      const totalPagar = totalQuantidade * tarefa.valor;

      return {
        tarefa,
        valoresSemana,
        totalQuantidade,
        totalPagar,
      };
    });
  }, [tarefasAlfabeticas, registrosDoMes, semanasDoMes]);

  const totalGeralPagar = useMemo(() => {
    return resumoPorTarefa.reduce((acc, item) => acc + item.totalPagar, 0);
  }, [resumoPorTarefa]);

  const totaisPagarPorSemana = useMemo(() => {
    return semanasDoMes.map((_, semanaIndex) => {
      return resumoPorTarefa.reduce((acc, item) => {
        return acc + item.valoresSemana[semanaIndex] * item.tarefa.valor;
      }, 0);
    });
  }, [semanasDoMes, resumoPorTarefa]);

  // Pavimento mais frequente por semana (considerando filtro de pedreiro)
  const pavimentoPorSemana = useMemo(() => {
    return semanasDoMes.map((semana) => {
      const registrosDaSemana = registrosDoMes.filter((r) => {
        const d = parseISO(r.data);
        return d >= semana.inicio && d <= semana.fim && r.pavimento;
      });

      if (registrosDaSemana.length === 0) return '';

      const freq: Record<string, number> = {};
      for (const r of registrosDaSemana) {
        const pav = r.pavimento.trim();
        if (pav) freq[pav] = (freq[pav] || 0) + 1;
      }

      return Object.entries(freq).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    });
  }, [semanasDoMes, registrosDoMes]);

  const registrosDataSelecionada = useMemo(() => {
    if (!selectedDate) {
      return [];
    }

    const dataSelecionada = format(selectedDate, 'yyyy-MM-dd');
    return registros.filter((r) => r.data === dataSelecionada);
  }, [registros, selectedDate]);

  const pedreirosComLancamentoNaData = useMemo(() => {
    return new Set(registrosDataSelecionada.map((registro) => registro.pedreiroId));
  }, [registrosDataSelecionada]);

  const tileClassName = ({ date, view }: { date: Date; view: string }) => {
    if (view !== 'month') {
      return '';
    }

    const dataStr = format(date, 'yyyy-MM-dd');
    const ehFeriado = feriados.some((f) => f.data === dataStr);
    if (ehFeriado) {
      return 'feriado-dia';
    }

    const temRegistro = registros.some((r) => r.data === dataStr);
    return temRegistro ? 'producao-dia' : '';
  };

  const tarefasProducaoPorId = useMemo(() => {
    return tarefas.reduce((acc, tarefa) => {
      acc[tarefa.id] = tarefa.nome;
      return acc;
    }, {} as Record<string, string>);
  }, [tarefas]);

  const diasComProducaoResumoDoPedreiro = useMemo(() => {
    const dias = new Set<string>();
    if (!pedreiroResumoSelecionadoId) {
      return dias;
    }

    registros.forEach((registro) => {
      if (registro.pedreiroId === pedreiroResumoSelecionadoId) {
        dias.add(registro.data);
      }
    });

    return dias;
  }, [registros, pedreiroResumoSelecionadoId]);

  const diasComFaltaResumoDoPedreiro = useMemo(() => {
    const dias = new Set<string>();
    if (!pedreiroResumoSelecionadoId) {
      return dias;
    }

    registros.forEach((registro) => {
      if (registro.pedreiroId !== pedreiroResumoSelecionadoId) {
        return;
      }

      if (isRegistroFalta(registro)) {
        dias.add(registro.data);
      }
    });

    return dias;
  }, [registros, pedreiroResumoSelecionadoId]);

  const tileClassNameResumoProducao = ({ date, view }: { date: Date; view: string }) => {
    if (view !== 'month') {
      return '';
    }

    const dataStr = format(date, 'yyyy-MM-dd');

    if (pedreiroResumoSelecionadoId && diasComFaltaResumoDoPedreiro.has(dataStr)) {
      return 'falta-dia';
    }

    if (feriados.some((f) => f.data === dataStr)) {
      return 'feriado-dia';
    }

    if (pedreiroResumoSelecionadoId && diasComProducaoResumoDoPedreiro.has(dataStr)) {
      return 'producao-dia';
    }

    return '';
  };

  const registrosResumoDataSelecionada = useMemo(() => {
    if (!dataResumoSelecionada || !pedreiroResumoSelecionadoId) {
      return [];
    }

    const dataStr = format(dataResumoSelecionada, 'yyyy-MM-dd');
    return registros.filter((registro) => {
      return registro.pedreiroId === pedreiroResumoSelecionadoId && registro.data === dataStr;
    });
  }, [registros, dataResumoSelecionada, pedreiroResumoSelecionadoId]);

  const totalQuantidadeResumoDiaSelecionado = useMemo(() => {
    return registrosResumoDataSelecionada.reduce((acc, registro) => acc + registro.quantidade, 0);
  }, [registrosResumoDataSelecionada]);

  const pedreiroResumoSelecionadoNome = useMemo(() => {
    return pedreiros.find((pedreiro) => pedreiro.id === pedreiroResumoSelecionadoId)?.nome || '';
  }, [pedreiros, pedreiroResumoSelecionadoId]);

  const diasResumoProducao = useMemo(() => {
    const inicioMes = format(startOfMonth(mesResumoAtivo), 'yyyy-MM-dd');
    const fimMes = format(endOfMonth(mesResumoAtivo), 'yyyy-MM-dd');
    const registrosPorData = new Map<string, ProducaoRegistro[]>();

    registros.forEach((registro) => {
      if (
        registro.pedreiroId !== pedreiroResumoSelecionadoId
        || registro.data < inicioMes
        || registro.data > fimMes
      ) {
        return;
      }

      const registrosDoDia = registrosPorData.get(registro.data) || [];
      registrosDoDia.push(registro);
      registrosPorData.set(registro.data, registrosDoDia);
    });

    return Array.from({ length: endOfMonth(mesResumoAtivo).getDate() }, (_, index) => {
      const data = new Date(mesResumoAtivo.getFullYear(), mesResumoAtivo.getMonth(), index + 1);
      const dataStr = format(data, 'yyyy-MM-dd');
      const registrosDoDia = registrosPorData.get(dataStr) || [];

      return {
        data,
        dataStr,
        registros: registrosDoDia,
        totalQuantidade: registrosDoDia.reduce((total, registro) => total + registro.quantidade, 0),
        ehFalta: registrosDoDia.some(isRegistroFalta),
        ehFeriado: feriados.some((feriado) => feriado.data === dataStr),
      };
    }).filter((dia) => dia.data.getDay() !== 0 && dia.data.getDay() !== 6 && !dia.ehFeriado);
  }, [mesResumoAtivo, registros, pedreiroResumoSelecionadoId, feriados]);

  const handleAbrirLancamento = (date: Date) => {
    setSelectedDate(date);
    setFormPedreiroId(pedreirosAtivos[0]?.id || '');
    setFormTarefaId(tarefas[0]?.id || '');
    setFormQuantidade('');
    setFormQuantidadeFormula(null);
    setFormPavimento('');
    setFormObservacao('');
    setFormPedreiroFaltou(false);
    setFormEhFeriado(isFeriado(date));
    setShowLancarDialog(true);
  };

  const handleAdicionarPedreiro = async () => {
    const nome = novoPedreiro.trim();

    if (!nome) {
      return;
    }

    const jaExiste = pedreirosAtivos.some((p) => p.nome.toLowerCase() === nome.toLowerCase());
    if (jaExiste) {
      toast({
        title: 'Pedreiro já cadastrado',
        description: 'Use outro nome ou remova o cadastro existente.',
      });
      return;
    }

    if (!obraId) {
      return;
    }

    const inativoMesmoNome = pedreiros.find(
      (p) => !p.ativo && p.nome.toLowerCase() === nome.toLowerCase()
    );

    if (inativoMesmoNome) {
      const { data, error } = await filtrarPorPagina(supabase
        .from('producao_pedreiros')
        .update({ nome, ativo: true, data_inativacao: null })
        .eq('id', inativoMesmoNome.id)
        .eq('obra_id', Number(obraId)), paginaId || null)
        .select('id, nome, ativo')
        .single();

      if (error || !data) {
        toast({
          title: 'Erro ao reativar pedreiro',
          description: 'Não foi possível atualizar no banco.',
          variant: 'destructive',
        });
        return;
      }

      setPedreiros((prev) =>
        prev.map((p) =>
          p.id === data.id
            ? { id: data.id, nome: data.nome, ativo: data.ativo !== false }
            : p
        )
      );
      setNovoPedreiro('');
      return;
    }

    const { data, error } = await supabase
      .from('producao_pedreiros')
      .insert({ obra_id: Number(obraId), pagina_id: paginaId || null, nome, ativo: true, data_inativacao: null })
      .select('id, nome, ativo')
      .single();

    if (error || !data) {
      toast({
        title: 'Erro ao salvar pedreiro',
        description: 'Não foi possível cadastrar no banco.',
        variant: 'destructive',
      });
      return;
    }

    setPedreiros((prev) => [...prev, { id: data.id, nome: data.nome, ativo: data.ativo !== false }]);
    setNovoPedreiro('');
  };

  const handleExcluirPedreiro = async (pedreiroId: string) => {
    if (!obraId) {
      return;
    }

    const pedreiro = pedreiros.find((p) => p.id === pedreiroId);
    const confirmou = window.confirm(
      `Retirar ${pedreiro?.nome || 'este pedreiro'} da lista de ativos? O histórico de produção será mantido para relatórios.`
    );

    if (!confirmou) {
      return;
    }

    const { error } = await filtrarPorPagina(supabase
      .from('producao_pedreiros')
      .update({ ativo: false, data_inativacao: new Date().toISOString() })
      .eq('id', pedreiroId)
      .eq('obra_id', Number(obraId)), paginaId || null);

    if (error) {
      toast({
        title: 'Erro ao retirar pedreiro da lista',
        description: 'Não foi possível atualizar no banco.',
        variant: 'destructive',
      });
      return;
    }

    setPedreiros((prev) => prev.map((p) => (p.id === pedreiroId ? { ...p, ativo: false } : p)));
    toast({
      title: 'Pedreiro retirado da lista',
      description: 'O histórico de produção foi mantido e continuará disponível nos relatórios.',
    });
  };

  const handleReativarPedreiro = async (pedreiroId: string) => {
    if (!obraId) {
      return;
    }

    const { data, error } = await filtrarPorPagina(supabase
      .from('producao_pedreiros')
      .update({ ativo: true, data_inativacao: null })
      .eq('id', pedreiroId)
      .eq('obra_id', Number(obraId)), paginaId || null)
      .select('id, nome, ativo')
      .single();

    if (error || !data) {
      toast({
        title: 'Erro ao reativar pedreiro',
        description: 'Não foi possível atualizar no banco.',
        variant: 'destructive',
      });
      return;
    }

    setPedreiros((prev) =>
      prev.map((p) => (p.id === data.id ? { id: data.id, nome: data.nome, ativo: data.ativo !== false } : p))
    );
  };

  const handleSalvarEdicaoPedreiro = async () => {
    if (!editandoPedreiro) return;
    const nome = editandoPedreiro.nome.trim();
    if (!nome) return;
    const jaExiste = pedreirosAtivos.some(
      (p) => p.nome.toLowerCase() === nome.toLowerCase() && p.id !== editandoPedreiro.id
    );
    if (jaExiste) {
      toast({ title: 'Nome já cadastrado', description: 'Escolha outro nome.' });
      return;
    }
    if (!obraId) {
      return;
    }

    const { data, error } = await filtrarPorPagina(supabase
      .from('producao_pedreiros')
      .update({ nome })
      .eq('id', editandoPedreiro.id)
      .eq('obra_id', Number(obraId)), paginaId || null)
      .select('id, nome')
      .single();

    if (error || !data) {
      toast({
        title: 'Erro ao editar pedreiro',
        description: 'Não foi possível atualizar no banco.',
        variant: 'destructive',
      });
      return;
    }

    setPedreiros((prev) => prev.map((p) => (p.id === data.id ? { ...p, nome: data.nome } : p)));
    setEditandoPedreiro(null);
  };

  const handleAdicionarTarefa = async () => {
    const nome = novaTarefa.trim();
    const valor = Number(novoValorTarefa.replace(',', '.'));

    if (!nome || Number.isNaN(valor) || valor <= 0) {
      toast({
        title: 'Dados inválidos',
        description: 'Informe nome da tarefa e valor acima de zero.',
        variant: 'destructive',
      });
      return;
    }

    const jaExiste = tarefas.some((t) => t.nome.toLowerCase() === nome.toLowerCase());
    if (jaExiste) {
      toast({
        title: 'Tarefa já cadastrada',
        description: 'Use outro nome ou remova a tarefa existente.',
      });
      return;
    }

    if (!obraId) {
      return;
    }

    const { data: tarefasOrdenadas, error: erroAoConsultarOrdem } = await supabase
      .from('producao_tarefas')
      .select('ordem')
      .eq('obra_id', Number(obraId))
      .order('ordem', { ascending: false })
      .limit(1);

    if (erroAoConsultarOrdem) {
      toast({
        title: 'Erro ao criar tarefa',
        description: erroAoConsultarOrdem.message,
        variant: 'destructive',
      });
      return;
    }

    const maiorOrdem = Math.max(
      tarefas.length > 0 ? Math.max(...tarefas.map((t) => t.ordem)) : 0,
      Number(tarefasOrdenadas?.[0]?.ordem || 0),
    );

    const { data, error } = await supabase
      .from('producao_tarefas')
      .insert({ obra_id: Number(obraId), pagina_id: paginaId || null, nome, valor, ordem: maiorOrdem + 1 })
      .select('id, nome, valor, ordem')
      .single();

    if (error || !data) {
      toast({
        title: 'Erro ao salvar tarefa',
        description: 'Não foi possível cadastrar no banco.',
        variant: 'destructive',
      });
      return;
    }

    setTarefas((prev) =>
      ordenarTarefas([
        ...prev,
        {
          id: data.id,
          nome: data.nome,
          valor: Number(data.valor),
          ordem: typeof data.ordem === 'number' ? data.ordem : maiorOrdem + 1,
        },
      ])
    );
    setNovaTarefa('');
    setNovoValorTarefa('');
  };

  const handleExcluirTarefa = async (tarefaId: string) => {
    if (!obraId) {
      return;
    }

    const { error } = await filtrarPorPagina(supabase
      .from('producao_tarefas')
      .delete()
      .eq('id', tarefaId)
      .eq('obra_id', Number(obraId)), paginaId || null);

    if (error) {
      toast({
        title: 'Erro ao excluir tarefa',
        description: 'Não foi possível remover no banco.',
        variant: 'destructive',
      });
      return;
    }

    setTarefas((prev) => prev.filter((t) => t.id !== tarefaId));
    setRegistros((prev) => prev.filter((r) => r.tarefaId !== tarefaId));
  };

  const handleSalvarEdicaoTarefa = async () => {
    if (!editandoTarefa) return;
    const nome = editandoTarefa.nome.trim();
    const valor = Number(editandoTarefa.valor.replace(',', '.'));
    if (!nome || Number.isNaN(valor) || valor <= 0) {
      toast({ title: 'Dados inválidos', description: 'Informe nome e valor acima de zero.', variant: 'destructive' });
      return;
    }
    const jaExiste = tarefas.some(
      (t) => t.nome.toLowerCase() === nome.toLowerCase() && t.id !== editandoTarefa.id
    );
    if (jaExiste) {
      toast({ title: 'Nome já cadastrado', description: 'Escolha outro nome.' });
      return;
    }
    if (!obraId) {
      return;
    }

    const { data, error } = await filtrarPorPagina(supabase
      .from('producao_tarefas')
      .update({ nome, valor })
      .eq('id', editandoTarefa.id)
      .eq('obra_id', Number(obraId)), paginaId || null)
      .select('id, nome, valor')
      .single();

    if (error || !data) {
      toast({
        title: 'Erro ao editar tarefa',
        description: 'Não foi possível atualizar no banco.',
        variant: 'destructive',
      });
      return;
    }

    setTarefas((prev) =>
      ordenarTarefas(
        prev.map((t) => (t.id === data.id ? { ...t, nome: data.nome, valor: Number(data.valor) } : t))
      )
    );
    setEditandoTarefa(null);
  };

  const handleMoverTarefa = async (tarefaId: string, direcao: 'up' | 'down') => {
    const idxAtual = tarefas.findIndex((t) => t.id === tarefaId);
    if (idxAtual === -1) {
      return;
    }

    const idxAlvo = direcao === 'up' ? idxAtual - 1 : idxAtual + 1;
    if (idxAlvo < 0 || idxAlvo >= tarefas.length) {
      return;
    }

    if (!obraId) {
      return;
    }

    const tarefaAtual = tarefas[idxAtual];
    const tarefaAlvo = tarefas[idxAlvo];

    const ordemAtual = tarefaAtual.ordem;
    const ordemAlvo = tarefaAlvo.ordem;

    const ordemTemporaria = -2147483648;

    const moverAtualParaTemp = await filtrarPorPagina(supabase
      .from('producao_tarefas')
      .update({ ordem: ordemTemporaria })
      .eq('id', tarefaAtual.id)
      .eq('obra_id', Number(obraId)), paginaId || null);

    if (moverAtualParaTemp.error) {
      toast({
        title: 'Erro ao reordenar',
        description: 'Não foi possível alterar a ordem das tarefas.',
        variant: 'destructive',
      });
      carregarDadosProducao();
      return;
    }

    const moverAlvoParaAtual = await filtrarPorPagina(supabase
      .from('producao_tarefas')
      .update({ ordem: ordemAtual })
      .eq('id', tarefaAlvo.id)
      .eq('obra_id', Number(obraId)), paginaId || null);

    if (moverAlvoParaAtual.error) {
      await filtrarPorPagina(supabase
        .from('producao_tarefas')
        .update({ ordem: ordemAtual })
        .eq('id', tarefaAtual.id)
        .eq('obra_id', Number(obraId)), paginaId || null);

      toast({
        title: 'Erro ao reordenar',
        description: 'Não foi possível alterar a ordem das tarefas.',
        variant: 'destructive',
      });
      carregarDadosProducao();
      return;
    }

    const moverTempParaAlvo = await filtrarPorPagina(supabase
      .from('producao_tarefas')
      .update({ ordem: ordemAlvo })
      .eq('id', tarefaAtual.id)
      .eq('obra_id', Number(obraId)), paginaId || null);

    if (moverTempParaAlvo.error) {
      toast({
        title: 'Erro ao reordenar',
        description: 'Não foi possível alterar a ordem das tarefas.',
        variant: 'destructive',
      });
      carregarDadosProducao();
      return;
    }

    setTarefas((prev) =>
      ordenarTarefas(
        prev.map((t) => {
          if (t.id === tarefaAtual.id) {
            return { ...t, ordem: ordemAlvo };
          }
          if (t.id === tarefaAlvo.id) {
            return { ...t, ordem: ordemAtual };
          }
          return t;
        })
      )
    );
  };

  const handleSalvarLancamento = async () => {
    if (!selectedDate) {
      return;
    }

    const hoje = startOfDay(new Date());
    const dataSelecionada = startOfDay(selectedDate);
    if (isAfter(dataSelecionada, hoje)) {
      const dataSelecionadaTexto = format(selectedDate, 'dd/MM/yyyy');
      const hojeTexto = format(hoje, 'dd/MM/yyyy');
      const confirmouDataFutura = window.confirm(
        `A data selecionada (${dataSelecionadaTexto}) é futura em relação a hoje (${hojeTexto}). Deseja salvar mesmo assim?`
      );

      if (!confirmouDataFutura) {
        toast({
          title: 'Lançamento cancelado',
          description: 'Selecione a data correta no calendário para continuar.',
        });
        return;
      }
    }

    if (!formPedreiroId || (!formPedreiroFaltou && !formTarefaId)) {
      toast({
        title: 'Campos obrigatórios',
        description: formPedreiroFaltou
          ? 'Selecione o pedreiro.'
          : 'Selecione pedreiro e serviço.',
        variant: 'destructive',
      });
      return;
    }

    const quantidadeBruta = formQuantidade.trim();
    const quantidadeCalculada = formPedreiroFaltou ? 0 : resolverQuantidade(formQuantidade);
    const lancamentoSomenteObservacao =
      !formPedreiroFaltou &&
      formObservacao.trim().length > 0 &&
      (quantidadeBruta === '' || quantidadeCalculada === 0);
    const quantidade = formPedreiroFaltou || lancamentoSomenteObservacao ? 0 : quantidadeCalculada;

    if (!formPedreiroFaltou && !lancamentoSomenteObservacao && (quantidade === null || quantidade <= 0)) {
      toast({
        title: 'Quantidade inválida',
        description: 'Informe uma quantidade maior que zero ou uma fórmula válida.',
        variant: 'destructive',
      });
      return;
    }

    const formulaDigitada = !formPedreiroFaltou && quantidadeBruta.startsWith('=') ? quantidadeBruta : null;
    const formulaParaSalvar = formPedreiroFaltou || lancamentoSomenteObservacao ? null : (formulaDigitada || formQuantidadeFormula);

    if (!formPedreiroFaltou && !lancamentoSomenteObservacao && quantidade !== null) {
      setFormQuantidade(formatQuantidade(quantidade));
    }

    if (!obraId) {
      return;
    }

    const tarefaParaSalvar = formTarefaId || tarefas[0]?.id || null;
    if (!tarefaParaSalvar) {
      toast({
        title: 'Serviço não encontrado',
        description: 'Cadastre uma tarefa para continuar.',
        variant: 'destructive',
      });
      return;
    }

    const payloadBase: Record<string, any> = {
      obra_id: Number(obraId),
      pagina_id: paginaId || null,
      data: format(selectedDate, 'yyyy-MM-dd'),
      pedreiro_id: formPedreiroId,
      tarefa_id: tarefaParaSalvar,
      quantidade,
      pavimento: formPedreiroFaltou ? null : (formPavimento.trim() || null),
      observacao: formPedreiroFaltou
        ? montarObservacaoFalta(formObservacao)
        : (formObservacao.trim() || null),
    };

    if (suportaQuantidadeFormula && formulaParaSalvar) {
      payloadBase.quantidade_formula = formulaParaSalvar;
    }

    const { data: authData } = await supabase.auth.getUser();
    const payloadComUserId = authData?.user?.id
      ? { ...payloadBase, user_id: authData.user.id }
      : payloadBase;

    let insertResp = await supabase
      .from('producao_registros')
      .insert(payloadComUserId as any)
      ;

    if (insertResp.error && erroColunaUserIdNaoExiste(insertResp.error) && 'user_id' in payloadComUserId) {
      insertResp = await supabase
        .from('producao_registros')
        .insert(payloadBase)
        ;
    }

    if (insertResp.error && erroColunaNaoExiste(insertResp.error, 'quantidade_formula')) {
      setSuportaQuantidadeFormula(false);
      const payloadSemFormula: Record<string, any> = { ...payloadBase };
      delete payloadSemFormula.quantidade_formula;

      const payloadSemFormulaComUser = authData?.user?.id
        ? { ...payloadSemFormula, user_id: authData.user.id }
        : payloadSemFormula;

      insertResp = await supabase
        .from('producao_registros')
        .insert(payloadSemFormulaComUser as any)
        ;

      if (insertResp.error && erroColunaUserIdNaoExiste(insertResp.error) && 'user_id' in payloadSemFormulaComUser) {
        insertResp = await supabase
          .from('producao_registros')
          .insert(payloadSemFormula)
          ;
      }
    }

    const { error } = insertResp;

    if (error) {
      const detalheBruto = montarDetalheErro(error);
      const detalheErro = detalheBruto ? ` (${detalheBruto})` : '';
      toast({
        title: 'Erro ao salvar lançamento',
        description: `Não foi possível salvar no banco.${detalheErro}`,
        variant: 'destructive',
      });
      return;
    }

    await carregarDadosProducao();
    setFormQuantidade('');
    setFormQuantidadeFormula(null);
    setFormPavimento('');
    setFormObservacao('');
    setFormPedreiroFaltou(false);
    toast({
      title: formPedreiroFaltou ? 'Falta registrada' : 'Produção lançada',
      description: formPedreiroFaltou
        ? `Falta registrada com sucesso em ${format(selectedDate, 'dd/MM/yyyy')}.`
        : `Registro salvo com sucesso em ${format(selectedDate, 'dd/MM/yyyy')}.`,
    });
  };

  const handleGerarPdfDiario = async () => {
    if (!selectedDate) {
      return;
    }

    if (registrosDataSelecionada.length === 0) {
      toast({
        title: 'Sem lançamentos',
        description: 'Não há produção lançada nesta data para gerar PDF.',
      });
      return;
    }

    try {
      const dataRef = format(selectedDate, 'dd/MM/yyyy');
      const nomeObraSeguro = obraNome
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'obra';
      const nomeArquivo = `producao_${nomeObraSeguro}_${format(selectedDate, 'dd-MM-yyyy')}.pdf`;

      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
      const margemX = 12;
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const contentWidth = pageWidth - margemX * 2;
      const labelWidth = 24;
      let cursorY = 0;

      const desenharCabecalho = (novaPagina: boolean) => {
        if (novaPagina) {
          pdf.addPage();
        }

        pdf.setFillColor(34, 63, 98);
        pdf.rect(0, 0, pageWidth, 22, 'F');

        pdf.setTextColor(255, 255, 255);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(13);
        pdf.text('Relatório de Produção Diária', margemX, 10.5);

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(9);
        pdf.text(`Data: ${dataRef}`, margemX, 16.5);

        pdf.setFillColor(242, 246, 252);
        pdf.setDrawColor(220, 228, 238);
        pdf.roundedRect(margemX, 27, contentWidth, 12, 2, 2, 'FD');

        pdf.setTextColor(34, 63, 98);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10);
        const obraTexto = pdf.splitTextToSize(`Obra: ${obraNome}`, contentWidth - 8);
        pdf.text(obraTexto, margemX + 4, 32.5);

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(9);
        pdf.text(`Lançamentos no dia: ${registrosDataSelecionada.length}`, margemX + 4, 36.7);

        cursorY = 45;
      };

      desenharCabecalho(false);

      const registrosOrdenados = [...registrosDataSelecionada].sort((a, b) => {
        const pedreiroA = pedreiros.find((p) => p.id === a.pedreiroId)?.nome || '';
        const pedreiroB = pedreiros.find((p) => p.id === b.pedreiroId)?.nome || '';
        return pedreiroA.localeCompare(pedreiroB, 'pt-BR');
      });

      const gruposPorPedreiro = registrosOrdenados.reduce<
        Record<string, { nome: string; registros: ProducaoRegistro[] }>
      >((acc, registro) => {
        const pedreiro = pedreiros.find((p) => p.id === registro.pedreiroId);
        const key = registro.pedreiroId || pedreiro?.nome || 'sem_pedreiro';
        if (!acc[key]) {
          acc[key] = {
            nome: pedreiro?.nome || 'Pedreiro não informado',
            registros: [],
          };
        }
        acc[key].registros.push(registro);
        return acc;
      }, {});

      const gruposOrdenados = Object.values(gruposPorPedreiro).sort((a, b) =>
        a.nome.localeCompare(b.nome, 'pt-BR')
      );

      for (const grupo of gruposOrdenados) {
        const blocos = grupo.registros.map((registro) => {
          const tarefa = tarefas.find((t) => t.id === registro.tarefaId);
          const faltou = isRegistroFalta(registro);
          const campos = faltou
            ? [
                { label: 'Status', value: 'Faltou' },
                { label: 'Motivo', value: getMotivoFalta(registro) || '-' },
              ]
            : [
                { label: 'Serviço', value: tarefa?.nome || 'Não informado' },
                { label: 'Quantidade', value: formatQuantidade(registro.quantidade) },
                { label: 'Pavimento', value: registro.pavimento || '-' },
                { label: 'Obs', value: registro.observacao || '-' },
              ];

          const linhasPorCampo = campos.map((campo) =>
            pdf.splitTextToSize(String(campo.value), contentWidth - labelWidth - 10)
          );

          return { campos, linhasPorCampo };
        });

        const alturaBlocos = blocos.reduce((soma, bloco, idx) => {
          const alturaCampos = bloco.linhasPorCampo.reduce(
            (subTotal, linhas) => subTotal + linhas.length * 4.6 + 1.4,
            0
          );
          const separador = idx < blocos.length - 1 ? 3.5 : 0;
          return soma + alturaCampos + separador;
        }, 0);

        const alturaCard = 10 + alturaBlocos;

        if (cursorY + alturaCard > pageHeight - 12) {
          desenharCabecalho(true);
        }

        pdf.setFillColor(250, 252, 255);
        pdf.setDrawColor(220, 228, 238);
        pdf.roundedRect(margemX, cursorY, contentWidth, alturaCard, 2.2, 2.2, 'FD');

        pdf.setTextColor(34, 63, 98);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(9.5);
        pdf.text(grupo.nome, margemX + 4, cursorY + 5.4);

        let linhaY = cursorY + 10;

        for (let blocoIdx = 0; blocoIdx < blocos.length; blocoIdx += 1) {
          const bloco = blocos[blocoIdx];

          for (let idx = 0; idx < bloco.campos.length; idx += 1) {
            const campo = bloco.campos[idx];
            const linhasValor = bloco.linhasPorCampo[idx];

            pdf.setTextColor(44, 62, 80);
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(9);
            pdf.text(`${campo.label}:`, margemX + 4, linhaY);

            pdf.setTextColor(33, 33, 33);
            pdf.setFont('helvetica', 'normal');
            for (let j = 0; j < linhasValor.length; j += 1) {
              pdf.text(linhasValor[j], margemX + 4 + labelWidth, linhaY + j * 4.6);
            }

            linhaY += linhasValor.length * 4.6 + 1.4;
          }

          if (blocoIdx < blocos.length - 1) {
            pdf.setDrawColor(225, 233, 242);
            pdf.line(margemX + 3, linhaY, margemX + contentWidth - 3, linhaY);
            linhaY += 3.5;
          }
        }

        cursorY += alturaCard + 4;
      }

      const { Capacitor } = await import('@capacitor/core');
      if (Capacitor.isNativePlatform()) {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        const { Share } = await import('@capacitor/share');
        const pdfBase64 = pdf.output('datauristring').split(',')[1];

        const result = await Filesystem.writeFile({
          path: nomeArquivo,
          data: pdfBase64,
          directory: Directory.Cache,
          recursive: true,
        });

        await Share.share({
          title: `Produção diária - ${dataRef}`,
          text: `Relatório de produção de ${dataRef} - ${obraNome}`,
          url: result.uri,
          dialogTitle: 'Compartilhar PDF de produção',
        });

        toast({
          title: 'PDF pronto',
          description: 'Compartilhamento iniciado com sucesso.',
        });
        return;
      }

      pdf.save(nomeArquivo);
      toast({
        title: 'PDF gerado',
        description: `Arquivo ${nomeArquivo} gerado com sucesso.`,
      });
    } catch (error) {
      console.error('Erro ao gerar PDF diário:', error);
      toast({
        title: 'Erro ao gerar PDF',
        description: 'Não foi possível gerar/compartilhar o PDF desta data.',
        variant: 'destructive',
      });
    }
  };

  const handleGerarPdfMensalPedreiro = async () => {
    if (!pedreiroResumoSelecionadoId) {
      toast({
        title: 'Selecione um pedreiro',
        description: 'Escolha um pedreiro no calendário para gerar o PDF mensal.',
      });
      return;
    }

    const pedreiroSelecionado = pedreiros.find((p) => p.id === pedreiroResumoSelecionadoId);
    const nomePedreiro = pedreiroSelecionado?.nome || 'Pedreiro';
    const inicioMes = startOfMonth(mesResumoAtivo);
    const fimMes = endOfMonth(mesResumoAtivo);

    const registrosMes = registros
      .filter((registro) => {
        if (registro.pedreiroId !== pedreiroResumoSelecionadoId) {
          return false;
        }
        const dataRegistro = parseISO(registro.data);
        return dataRegistro >= inicioMes && dataRegistro <= fimMes;
      })
      .sort((a, b) => a.data.localeCompare(b.data));

    if (registrosMes.length === 0) {
      toast({
        title: 'Sem produção no mês',
        description: `${nomePedreiro} não possui lançamentos no mês exibido no calendário.`,
      });
      return;
    }

    try {
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const margemX = 12;
      const areaUtil = pageWidth - margemX * 2;
      const alturaRodape = 12;
      let cursorY = 14;

      const mesLabel = format(mesResumoAtivo, "MMMM 'de' yyyy", { locale: ptBR });
      const nomeObraSeguro = obraNome
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'obra';
      const nomePedreiroSeguro = nomePedreiro
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'pedreiro';
      const nomeArquivo = `producao_mensal_${nomeObraSeguro}_${nomePedreiroSeguro}_${format(mesResumoAtivo, 'MM-yyyy')}.pdf`;

      const garantirEspaco = (alturaNecessaria: number) => {
        if (cursorY + alturaNecessaria <= pageHeight - alturaRodape) {
          return;
        }
        pdf.addPage();
        cursorY = 14;
      };

      const escreverLinhas = (linhas: string[], tamanho = 9.5, cor: [number, number, number] = [33, 33, 33]) => {
        pdf.setFontSize(tamanho);
        pdf.setTextColor(cor[0], cor[1], cor[2]);
        linhas.forEach((linha) => {
          const quebradas = pdf.splitTextToSize(linha, areaUtil);
          const alturaBloco = quebradas.length * 4.8;
          garantirEspaco(alturaBloco + 1.5);
          quebradas.forEach((q) => {
            pdf.text(q, margemX, cursorY);
            cursorY += 4.8;
          });
          cursorY += 1.5;
        });
      };

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(13);
      pdf.setTextColor(34, 63, 98);
      pdf.text('Relatório Mensal de Produção - Pedreiro', margemX, cursorY);
      cursorY += 7;

      pdf.setFont('helvetica', 'normal');
      escreverLinhas([
        `Obra: ${obraNome}`,
        `Pedreiro: ${nomePedreiro}${pedreiroSelecionado?.ativo ? '' : ' (inativo)'}`,
        `Mês de referência: ${mesLabel}`,
      ]);

      const gruposPorData = registrosMes.reduce<Record<string, ProducaoRegistro[]>>((acc, registro) => {
        if (!acc[registro.data]) {
          acc[registro.data] = [];
        }
        acc[registro.data].push(registro);
        return acc;
      }, {});

      const datasOrdenadas = Object.keys(gruposPorData).sort();
      let totalMensalPagar = 0;

      for (const dataStr of datasOrdenadas) {
        const registrosDia = gruposPorData[dataStr];
        const dataObj = parseISO(dataStr);
        const cabecalhoDia = format(dataObj, "EEEE, dd/MM/yyyy", { locale: ptBR });
        const totalDiaQuantidade = registrosDia.reduce((acc, r) => acc + r.quantidade, 0);
        const totalDiaPagar = registrosDia.reduce((acc, r) => {
          const tarefa = tarefas.find((t) => t.id === r.tarefaId);
          return acc + (tarefa ? r.quantidade * tarefa.valor : 0);
        }, 0);

        totalMensalPagar += totalDiaPagar;

        garantirEspaco(11);
        
        // Linha simples de separação antes do dia
        pdf.setDrawColor(200, 210, 224);
        pdf.setLineWidth(0.3);
        pdf.line(margemX, cursorY - 2, margemX + areaUtil, cursorY - 2);
        cursorY += 1.5;

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10.5);
        pdf.setTextColor(34, 63, 98);
        pdf.text(cabecalhoDia, margemX, cursorY);
        cursorY += 5.5;

        for (const registro of registrosDia) {
          const tarefa = tarefas.find((t) => t.id === registro.tarefaId);
          const faltou = isRegistroFalta(registro);
          const detalhe = faltou
            ? `Falta${getMotivoFalta(registro) ? ` | Motivo: ${getMotivoFalta(registro)}` : ''}`
            : `${tarefa?.nome || 'Serviço não identificado'} | Qtd: ${formatQuantidade(registro.quantidade)}${registro.pavimento ? ` | Pav.: ${registro.pavimento}` : ''}${registro.observacao ? ` | Obs: ${registro.observacao}` : ''}`;

          pdf.setFont('helvetica', 'normal');
          escreverLinhas([`• ${detalhe}`], 10);
        }

        pdf.setFont('helvetica', 'normal');
        escreverLinhas(
          [
            `Total do dia: ${formatQuantidade(totalDiaQuantidade)} | A pagar: ${formatCurrency(totalDiaPagar)}`,
          ],
          9.5,
          [0, 0, 0]
        );

        cursorY += 2.5;
      }

      garantirEspaco(12);
      pdf.setDrawColor(200, 210, 224);
      pdf.line(margemX, cursorY, margemX + areaUtil, cursorY);
      cursorY += 4.5;
      pdf.setFont('helvetica', 'bold');
      escreverLinhas([`Total mensal a pagar: ${formatCurrency(totalMensalPagar)}`], 10, [34, 63, 98]);

      const { Capacitor } = await import('@capacitor/core');
      if (Capacitor.isNativePlatform()) {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        const { Share } = await import('@capacitor/share');
        const pdfBase64 = pdf.output('datauristring').split(',')[1];

        const result = await Filesystem.writeFile({
          path: nomeArquivo,
          data: pdfBase64,
          directory: Directory.Cache,
          recursive: true,
        });

        await Share.share({
          title: `Produção mensal - ${nomePedreiro}`,
          text: `Produção mensal de ${nomePedreiro} (${mesLabel}) - ${obraNome}`,
          url: result.uri,
          dialogTitle: 'Compartilhar PDF de produção mensal',
        });

        toast({
          title: 'PDF pronto',
          description: 'Compartilhamento iniciado com sucesso.',
        });
        return;
      }

      pdf.save(nomeArquivo);
      toast({
        title: 'PDF gerado',
        description: `Arquivo ${nomeArquivo} gerado com sucesso.`,
      });
    } catch (error) {
      console.error('Erro ao gerar PDF mensal do pedreiro:', error);
      toast({
        title: 'Erro ao gerar PDF',
        description: 'Não foi possível gerar o PDF mensal deste pedreiro.',
        variant: 'destructive',
      });
    }
  };

  const handleExcluirRegistro = async (registroId: string) => {
    if (!obraId) {
      return;
    }

    const { error } = await filtrarPorPagina(supabase
      .from('producao_registros')
      .delete()
      .eq('id', registroId)
      .eq('obra_id', Number(obraId)), paginaId || null);

    if (error) {
      toast({
        title: 'Erro ao excluir lançamento',
        description: 'Não foi possível remover no banco.',
        variant: 'destructive',
      });
      return;
    }

    setRegistros((prev) => prev.filter((r) => r.id !== registroId));
  };

  const isFeriado = (data: Date) => {
    const dataStr = format(data, 'yyyy-MM-dd');
    return feriados.some((f) => f.data === dataStr);
  };

  const handleSalvarFeriado = async () => {
    if (!selectedDate || !obraId) {
      return;
    }

    const dataStr = format(selectedDate, 'yyyy-MM-dd');
    
    // Se já é feriado, deletar
    const feriadoExistente = feriados.find((f) => f.data === dataStr);
    if (feriadoExistente) {
      const { error } = await supabase
        .from('feriados_producao')
        .delete()
        .eq('id', feriadoExistente.id)
        .eq('obra_id', Number(obraId));

      if (error) {
        toast({
          title: 'Erro ao remover feriado',
          description: 'Não foi possível remover do banco.',
          variant: 'destructive',
        });
        return;
      }

      setFeriados((prev) => prev.filter((f) => f.id !== feriadoExistente.id));
      setFormEhFeriado(false);
      toast({
        title: 'Feriado removido',
        description: 'O dia foi removido da lista de feriados.',
      });
      return;
    }

    // Se não é feriado, criar
    const { data, error } = await supabase
      .from('feriados_producao')
      .insert({
        obra_id: Number(obraId),
        data: dataStr,
        descricao: formObservacao.trim() || null,
      })
      .select('id, data, descricao')
      .single();

    if (error || !data) {
      toast({
        title: 'Erro ao salvar feriado',
        description: 'Não foi possível adicionar o feriado.',
        variant: 'destructive',
      });
      return;
    }

    setFeriados((prev) => [
      ...prev,
      {
        id: data.id,
        data: data.data,
        descricao: data.descricao || '',
      },
    ]);
    setFormEhFeriado(true);
    toast({
      title: 'Feriado adicionado',
      description: `${format(selectedDate, "dd 'de' MMMM", { locale: ptBR })} marcado como feriado.`,
    });
  };

  const handleIniciarEdicaoRegistro = (registro: ProducaoRegistro) => {
    const faltou = isRegistroFalta(registro);
    setEditandoRegistro({
      id: registro.id,
      pedreiroId: registro.pedreiroId,
      tarefaId: registro.tarefaId,
      quantidade: faltou ? '0' : (registro.quantidadeFormula || formatQuantidade(registro.quantidade)),
      pavimento: faltou ? '' : (registro.pavimento || ''),
      observacao: faltou ? getMotivoFalta(registro) : (registro.observacao || ''),
      faltou,
    });
  };

  const handleResolverFormulaQuantidadeForm = () => {
    if (!formQuantidade.trim().startsWith('=')) {
      setFormQuantidadeFormula(null);
      return;
    }

    const resultado = resolverQuantidade(formQuantidade);
    if (resultado === null) {
      toast({
        title: 'Fórmula inválida',
        description: 'Revise a expressão. Exemplo: =2,3*6*2+8,6*2*5',
        variant: 'destructive',
      });
      return;
    }

    setFormQuantidadeFormula(formQuantidade.trim());
    setFormQuantidade(formatQuantidade(resultado));
  };

  const handleResolverFormulaQuantidadeEdicao = () => {
    if (!editandoRegistro || !editandoRegistro.quantidade.trim().startsWith('=')) {
      return;
    }

    const resultado = resolverQuantidade(editandoRegistro.quantidade);
    if (resultado === null) {
      toast({
        title: 'Fórmula inválida',
        description: 'Revise a expressão. Exemplo: =2,3*6*2+8,6*2*5',
        variant: 'destructive',
      });
      return;
    }

    // Na edicao mantemos a formula visivel para permitir ajustes.
  };

  const handleSalvarEdicaoRegistro = async () => {
    if (!editandoRegistro || !obraId) {
      return;
    }

    if (!editandoRegistro.pedreiroId || (!editandoRegistro.faltou && !editandoRegistro.tarefaId)) {
      toast({
        title: 'Campos obrigatórios',
        description: editandoRegistro.faltou
          ? 'Selecione o pedreiro.'
          : 'Selecione pedreiro e serviço.',
        variant: 'destructive',
      });
      return;
    }

    const quantidadeBruta = editandoRegistro.quantidade.trim();
    const quantidadeCalculada = editandoRegistro.faltou ? 0 : resolverQuantidade(editandoRegistro.quantidade);
    const edicaoSomenteObservacao =
      !editandoRegistro.faltou &&
      editandoRegistro.observacao.trim().length > 0 &&
      (quantidadeBruta === '' || quantidadeCalculada === 0);
    const quantidade = editandoRegistro.faltou || edicaoSomenteObservacao ? 0 : quantidadeCalculada;

    if (!editandoRegistro.faltou && !edicaoSomenteObservacao && (quantidade === null || quantidade <= 0)) {
      toast({
        title: 'Quantidade inválida',
        description: 'Informe uma quantidade maior que zero ou uma fórmula válida.',
        variant: 'destructive',
      });
      return;
    }

    const formulaDigitada = !editandoRegistro.faltou && quantidadeBruta.startsWith('=')
      ? quantidadeBruta
      : null;

    const tarefaParaSalvar = editandoRegistro.tarefaId || tarefas[0]?.id || null;
    if (!tarefaParaSalvar) {
      toast({
        title: 'Serviço não encontrado',
        description: 'Cadastre uma tarefa para continuar.',
        variant: 'destructive',
      });
      return;
    }

    const payloadEdicao: Record<string, any> = {
      pedreiro_id: editandoRegistro.pedreiroId,
      tarefa_id: tarefaParaSalvar,
      quantidade,
      pavimento: editandoRegistro.faltou ? null : (editandoRegistro.pavimento.trim() || null),
      observacao: editandoRegistro.faltou
        ? montarObservacaoFalta(editandoRegistro.observacao)
        : (editandoRegistro.observacao.trim() || null),
    };

    if (suportaQuantidadeFormula) {
      payloadEdicao.quantidade_formula = editandoRegistro.faltou || edicaoSomenteObservacao ? null : formulaDigitada;
    }

    let updateResp = await filtrarPorPagina(supabase
      .from('producao_registros')
      .update(payloadEdicao)
      .eq('id', editandoRegistro.id)
      .eq('obra_id', Number(obraId)), paginaId || null);

    if (updateResp.error && erroColunaNaoExiste(updateResp.error, 'quantidade_formula')) {
      setSuportaQuantidadeFormula(false);
      const payloadEdicaoSemFormula: Record<string, any> = { ...payloadEdicao };
      delete payloadEdicaoSemFormula.quantidade_formula;

      updateResp = await filtrarPorPagina(supabase
        .from('producao_registros')
        .update(payloadEdicaoSemFormula)
        .eq('id', editandoRegistro.id)
        .eq('obra_id', Number(obraId)), paginaId || null);
    }

    const { error: updateError } = updateResp;

    if (updateError) {
      const partesErro = [updateError?.message, updateError?.details, updateError?.hint].filter(Boolean);
      const detalheErro = partesErro.length > 0 ? ` (${partesErro.join(' | ')})` : '';
      toast({
        title: 'Erro ao editar lançamento',
        description: `Não foi possível atualizar no banco.${detalheErro}`,
        variant: 'destructive',
      });
      return;
    }

    await carregarDadosProducao();

    setEditandoRegistro(null);
    toast({
      title: 'Lançamento atualizado',
      description: 'As alterações foram salvas com sucesso.',
    });
  };

  const irMesAnterior = () => setTabelaMes((prev) => subMonths(prev, 1));
  const irProximoMes = () => setTabelaMes((prev) => addMonths(prev, 1));

  const todosNaTabelaIds = ['all', ...pedreirosTabelaDisponiveis.map((p) => p.id)];
  const idxPedreiroAtual = todosNaTabelaIds.indexOf(tabelaPedreiroId);

  const irPedreiroAnterior = () => {
    const prevIdx = (idxPedreiroAtual - 1 + todosNaTabelaIds.length) % todosNaTabelaIds.length;
    setTabelaPedreiroId(todosNaTabelaIds[prevIdx]);
  };

  const irProximoPedreiro = () => {
    const nextIdx = (idxPedreiroAtual + 1) % todosNaTabelaIds.length;
    setTabelaPedreiroId(todosNaTabelaIds[nextIdx]);
  };

  const pedreiroAtual = pedreirosTabelaDisponiveis.find((p) => p.id === tabelaPedreiroId);
  const tabelaTitulo = tabelaPedreiroId === 'all'
    ? 'Toda a Equipe'
    : (pedreiroAtual?.nome || 'Pedreiro');
  const paginaEmpreitaAtual = paginasEmpreita.find((pagina) =>
    pagina.id === paginaId && pagina.tipo === 'empreita' && !pagina.arquivada
  );
  const paginaHidraulica = paginasEmpreita.find((pagina) => pagina.tipo === 'hidraulica');
  const paginaEletrica = paginasEmpreita.find((pagina) => pagina.tipo === 'eletrica');
  const paginasEmpreitaPersonalizadasAtivas = useMemo(
    () => paginasEmpreita.filter((pagina) => pagina.tipo === 'empreita' && !pagina.arquivada),
    [paginasEmpreita],
  );
  const paginasEmpreitaAtivas = useMemo(
    () => paginasEmpreita.filter((pagina) => !pagina.arquivada),
    [paginasEmpreita],
  );
  const paginasEmpreitaArquivadas = useMemo(
    () => paginasEmpreita.filter((pagina) => pagina.arquivada),
    [paginasEmpreita],
  );

  const abrirNovaPaginaEmpreita = () => {
    setPaginaEmEdicao(null);
    setNomePagina('');
    setShowPaginaDialog(true);
  };

  const abrirEdicaoPaginaEmpreita = (pagina: PaginaEmpreita) => {
    setPaginaEmEdicao(pagina);
    setNomePagina(pagina.nome);
    setShowPaginaDialog(true);
  };

  const menuOpcoesPagina = (pagina: PaginaEmpreita) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          aria-label={`Opções de ${pagina.nome}`}
          title={`Opções de ${pagina.nome}`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => abrirEdicaoPaginaEmpreita(pagina)} className="cursor-pointer">
          <Pencil className="mr-2 h-4 w-4" />
          Renomear
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => setPaginaParaArquivar(pagina)}
          className="cursor-pointer text-red-600 focus:text-red-600"
        >
          <Archive className="mr-2 h-4 w-4" />
          Arquivar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const handleSalvarPaginaEmpreita = async () => {
    if (!obraId) {
      return;
    }

    const nome = nomePagina.trim();
    if (!nome) {
      toast({ title: 'Nome obrigatório', description: 'Informe o nome da página.', variant: 'destructive' });
      return;
    }

    const nomeDuplicado = paginasEmpreitaAtivas.some((pagina) =>
      pagina.id !== paginaEmEdicao?.id
      && pagina.nome.toLocaleLowerCase('pt-BR') === nome.toLocaleLowerCase('pt-BR')
    );
    if (nomeDuplicado) {
      toast({ title: 'Nome já cadastrado', description: 'Escolha outro nome para esta página.', variant: 'destructive' });
      return;
    }

    setSalvandoPagina(true);
    try {
      if (paginaEmEdicao) {
        const { data, error } = await supabase
          .from('producao_empreita_paginas')
          .update({ nome })
          .eq('id', paginaEmEdicao.id)
          .eq('obra_id', Number(obraId))
          .select('id, nome, arquivada, tipo')
          .single();

        if (error || !data) {
          toast({
            title: 'Erro ao renomear página',
            description: error?.message || 'Não foi possível atualizar o nome da página.',
            variant: 'destructive',
          });
          return;
        }

        const paginaAtualizada = {
          id: data.id,
          nome: data.nome,
          arquivada: Boolean(data.arquivada),
          tipo: data.tipo,
        };
        setPaginasEmpreita((prev) => prev.map((pagina) => pagina.id === data.id ? paginaAtualizada : pagina));
        toast({ title: 'Página renomeada', description: `A página agora se chama ${data.nome}.` });
      } else {
        const { data, error } = await supabase
          .from('producao_empreita_paginas')
          .insert({ obra_id: Number(obraId), nome, tipo: 'empreita' })
          .select('id, nome, arquivada, tipo')
          .single();

        if (error || !data) {
          toast({
            title: 'Erro ao criar empreita',
            description: error?.message || 'Não foi possível criar a página.',
            variant: 'destructive',
          });
          return;
        }

        const novaPagina = {
          id: data.id,
          nome: data.nome,
          arquivada: Boolean(data.arquivada),
          tipo: data.tipo,
        };
        setPaginasEmpreita((prev) => [...prev, novaPagina]);
        toast({ title: 'Empreita criada', description: `A página ${data.nome} está pronta para uso.` });
        navigate(`/obras/${obraId}/producao/empreita/${data.id}`);
      }

      setShowPaginaDialog(false);
      setPaginaEmEdicao(null);
      setNomePagina('');
    } catch (error) {
      toast({
        title: 'Erro ao salvar página',
        description: error instanceof Error ? error.message : 'Não foi possível salvar a empreita.',
        variant: 'destructive',
      });
    } finally {
      setSalvandoPagina(false);
    }
  };

  const handleArquivarPaginaEmpreita = async () => {
    if (!obraId || !paginaParaArquivar) {
      return;
    }

    const { error } = await supabase
      .from('producao_empreita_paginas')
      .update({ arquivada: true })
      .eq('id', paginaParaArquivar.id)
      .eq('obra_id', Number(obraId));

    if (error) {
      toast({
        title: 'Erro ao arquivar página',
        description: error.message,
        variant: 'destructive',
      });
      return;
    }

    setPaginasEmpreita((prev) => prev.map((pagina) =>
      pagina.id === paginaParaArquivar.id ? { ...pagina, arquivada: true } : pagina
    ));
    if (paginaId === paginaParaArquivar.id) {
      navigate(`/obras/${obraId}/producao`);
    }
    toast({
      title: 'Página arquivada',
      description: 'A página foi ocultada. Os dados associados foram preservados.',
    });
    setPaginaParaArquivar(null);
  };

  const handleRestaurarPaginaEmpreita = async (pagina: PaginaEmpreita) => {
    if (!obraId) {
      return;
    }

    const nomeEmUso = paginasEmpreitaAtivas.some((item) =>
      item.id !== pagina.id
      && item.nome.toLocaleLowerCase('pt-BR') === pagina.nome.toLocaleLowerCase('pt-BR')
    );
    if (nomeEmUso) {
      toast({
        title: 'Não foi possível restaurar',
        description: 'Outra página ativa já usa esse nome. Renomeie-a antes de restaurar esta página.',
        variant: 'destructive',
      });
      return;
    }

    const { data, error } = await supabase
      .from('producao_empreita_paginas')
      .update({ arquivada: false })
      .eq('id', pagina.id)
      .eq('obra_id', Number(obraId))
      .select('id, nome, arquivada, tipo')
      .single();

    if (error || !data) {
      toast({
        title: 'Erro ao restaurar página',
        description: error?.message || 'Não foi possível restaurar a página.',
        variant: 'destructive',
      });
      return;
    }

    setPaginasEmpreita((prev) => prev.map((item) =>
      item.id === data.id
        ? { id: data.id, nome: data.nome, arquivada: false, tipo: data.tipo }
        : item
    ));
    toast({ title: 'Página restaurada', description: `A página ${data.nome} voltou para a lista.` });
  };

  const handleExportarExcelMensal = async () => {
    const semanas = montarSemanasDoMes(tabelaMes);
    const inicioMes = startOfMonth(tabelaMes);
    const fimMes = endOfMonth(tabelaMes);
    const inicioMesIso = format(inicioMes, 'yyyy-MM-dd');
    const fimMesIso = format(fimMes, 'yyyy-MM-dd');
    const chaveMesReferencia = format(tabelaMes, 'yyyy-MM');
    const ehDoMesReferencia = (dataIso?: string | null) => normalizarDataISO(dataIso).slice(0, 7) === chaveMesReferencia;

    const idsComDadosNoMes = new Set(
      registros
        .filter((r) => {
          return ehDoMesReferencia(r.data);
        })
        .map((r) => r.pedreiroId)
    );

    const pedreirosParaExportar = pedreiros
      .filter((p) => p.ativo || idsComDadosNoMes.has(p.id))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

    if (pedreirosParaExportar.length === 0) {
      toast({
        title: 'Nada para exportar',
        description: 'Não há pedreiros para gerar o arquivo deste mês.',
      });
      return;
    }

    type TarefaHidraulicaExport = {
      id: string;
      pagina_id: string | null;
      nome: string;
      valor: number;
      metragem_prevista: number;
      ordem: number;
    };

    type EncanadorHidraulicaExport = {
      id: string;
      pagina_id: string | null;
      nome: string;
      ativo: boolean;
      valor_diaria: number;
    };

    type RegistroHidraulicaExport = {
      id: string;
      pagina_id: string | null;
      encanador_id: string;
      tarefa_id: string | null;
      eh_diaria: boolean;
      fator_diaria: number;
      valor: number | null;
      data: string;
      data_inicio: string;
      data_fim?: string;
      metragem: number | null;
    };

    type TarefaEletricaExport = Omit<TarefaHidraulicaExport, 'pagina_id'>;

    type EletricistaEletricaExport = {
      id: string;
      nome: string;
      ativo: boolean;
      valor_diaria: number;
    };

    type RegistroEletricaExport = Omit<RegistroHidraulicaExport, 'pagina_id' | 'encanador_id'> & {
      eletricista_id: string;
    };

    let tarefasHidraulica: TarefaHidraulicaExport[] = [];
    let encanadoresHidraulica: EncanadorHidraulicaExport[] = [];
    let registrosHidraulica: RegistroHidraulicaExport[] = [];
    let tarefasEletrica: TarefaEletricaExport[] = [];
    let eletricistasEletrica: EletricistaEletricaExport[] = [];
    let registrosEletrica: RegistroEletricaExport[] = [];

    type GrupoHidraulicaExport = {
      paginaId: string | null;
      nome: string;
      tipoResumo: string;
      tarefas: TarefaHidraulicaExport[];
      encanadores: EncanadorHidraulicaExport[];
      registros: RegistroHidraulicaExport[];
    };

    const [
      tarefasHidraulicaResp,
      encanadoresHidraulicaResp,
      registrosHidraulicaResp,
      tarefasEletricaResp,
      eletricistasEletricaResp,
      registrosEletricaResp,
    ] = await Promise.all([
      supabase
        .from('producao_hidraulica_tarefas')
        .select('id, pagina_id, nome, valor, metragem_prevista, ordem')
        .eq('obra_id', Number(obraId))
        .order('ordem', { ascending: true })
        .order('nome', { ascending: true }),
      supabase
        .from('producao_hidraulica_encanadores')
        .select('id, pagina_id, nome, ativo, valor_diaria')
        .eq('obra_id', Number(obraId))
        .order('nome', { ascending: true }),
      supabase
        .from('producao_hidraulica_registros')
        .select('id, pagina_id, encanador_id, tarefa_id, eh_diaria, fator_diaria, valor, data, data_inicio, data_fim, metragem')
        .eq('obra_id', Number(obraId)),
      supabase
        .from('producao_eletrica_tarefas')
        .select('id, nome, valor, metragem_prevista, ordem')
        .eq('obra_id', Number(obraId))
        .order('ordem', { ascending: true })
        .order('nome', { ascending: true }),
      supabase
        .from('producao_eletrica_eletricistas')
        .select('id, nome, ativo, valor_diaria')
        .eq('obra_id', Number(obraId))
        .order('nome', { ascending: true }),
      supabase
        .from('producao_eletrica_registros')
        .select('id, eletricista_id, tarefa_id, eh_diaria, fator_diaria, valor, data, data_inicio, data_fim, metragem')
        .eq('obra_id', Number(obraId)),
    ]);

    const erroHidraulica = tarefasHidraulicaResp.error || encanadoresHidraulicaResp.error || registrosHidraulicaResp.error;
    if (erroHidraulica) {
      const msg = `${erroHidraulica.message || ''} ${erroHidraulica.details || ''}`.toLowerCase();
      const tabelaNaoExiste =
        msg.includes('does not exist') || msg.includes('relation') || msg.includes('not found');

      if (!tabelaNaoExiste) {
        toast({
          title: 'Aviso na exportação',
          description: 'Excel gerado sem a aba Hidráulica por falha ao ler os dados.',
          variant: 'destructive',
        });
      }
    } else {
      tarefasHidraulica = (tarefasHidraulicaResp.data || []).map((t) => ({
        id: t.id,
        pagina_id: t.pagina_id || null,
        nome: t.nome,
        valor: Number(t.valor || 0),
        metragem_prevista: Number(t.metragem_prevista || 0),
        ordem: Number(t.ordem || 0),
      }));

      encanadoresHidraulica = (encanadoresHidraulicaResp.data || []).map((e) => ({
        id: e.id,
        pagina_id: e.pagina_id || null,
        nome: e.nome,
        ativo: Boolean(e.ativo),
        valor_diaria: Number(e.valor_diaria || 0),
      }));

      registrosHidraulica = (registrosHidraulicaResp.data || []).map((r) => ({
        id: r.id,
        pagina_id: r.pagina_id || null,
        encanador_id: r.encanador_id,
        tarefa_id: r.tarefa_id || null,
        eh_diaria: Boolean(r.eh_diaria),
        fator_diaria: Number(r.fator_diaria || 1) === 0.5 ? 0.5 : 1,
        valor: r.valor === null || r.valor === undefined ? null : Number(r.valor),
        data: normalizarDataISO(r.data),
        data_inicio: normalizarDataISO(r.data_inicio),
        data_fim: normalizarDataISO(r.data_fim) || undefined,
        metragem: r.metragem === null || r.metragem === undefined ? null : Number(r.metragem),
      }));
    }

    const erroEletrica = tarefasEletricaResp.error || eletricistasEletricaResp.error || registrosEletricaResp.error;
    if (erroEletrica) {
      const msg = `${erroEletrica.message || ''} ${erroEletrica.details || ''}`.toLowerCase();
      const tabelaNaoExiste =
        msg.includes('does not exist') || msg.includes('relation') || msg.includes('not found');

      if (!tabelaNaoExiste) {
        toast({
          title: 'Aviso na exportação',
          description: 'Excel gerado sem a aba Elétrica por falha ao ler os dados.',
          variant: 'destructive',
        });
      }
    } else {
      tarefasEletrica = (tarefasEletricaResp.data || []).map((t) => ({
        id: t.id,
        nome: t.nome,
        valor: Number(t.valor || 0),
        metragem_prevista: Number(t.metragem_prevista || 0),
        ordem: Number(t.ordem || 0),
      }));

      eletricistasEletrica = (eletricistasEletricaResp.data || []).map((e) => ({
        id: e.id,
        nome: e.nome,
        ativo: Boolean(e.ativo),
        valor_diaria: Number(e.valor_diaria || 0),
      }));

      registrosEletrica = (registrosEletricaResp.data || []).map((r) => ({
        id: r.id,
        eletricista_id: r.eletricista_id,
        tarefa_id: r.tarefa_id || null,
        eh_diaria: Boolean(r.eh_diaria),
        fator_diaria: Number(r.fator_diaria || 1) === 0.5 ? 0.5 : 1,
        valor: r.valor === null || r.valor === undefined ? null : Number(r.valor),
        data: normalizarDataISO(r.data),
        data_inicio: normalizarDataISO(r.data_inicio),
        data_fim: normalizarDataISO(r.data_fim) || undefined,
        metragem: r.metragem === null || r.metragem === undefined ? null : Number(r.metragem),
      }));
    }

    const gruposHidraulicaExport: GrupoHidraulicaExport[] = [
      {
        paginaId: null,
        nome: paginasEmpreita.find((pagina) => pagina.tipo === 'hidraulica')?.nome || 'Hidráulica',
        tipoResumo: 'ENCANADOR',
        tarefas: tarefasHidraulica.filter((tarefa) => tarefa.pagina_id === null),
        encanadores: encanadoresHidraulica.filter((encanador) => encanador.pagina_id === null),
        registros: registrosHidraulica.filter((registro) => registro.pagina_id === null),
      },
      ...paginasEmpreita
        .filter((pagina) => pagina.tipo === 'empreita')
        .map((pagina) => ({
          paginaId: pagina.id,
          nome: pagina.nome,
          tipoResumo: pagina.nome.toLocaleUpperCase('pt-BR'),
          tarefas: tarefasHidraulica.filter((tarefa) => tarefa.pagina_id === pagina.id),
          encanadores: encanadoresHidraulica.filter((encanador) => encanador.pagina_id === pagina.id),
          registros: registrosHidraulica.filter((registro) => registro.pagina_id === pagina.id),
        })),
    ];

    gruposHidraulicaExport.forEach((grupo) => {
      const idsEncanadoresComDadosNoMes = new Set(
        grupo.registros
          .filter((registro) => ehDoMesReferencia(registro.data))
          .map((registro) => registro.encanador_id)
      );
      grupo.encanadores = grupo.encanadores
        .filter((encanador) => idsEncanadoresComDadosNoMes.has(encanador.id))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    });

    const colaboradoresHidraulicaParaExportar = gruposHidraulicaExport.flatMap((grupo) =>
      grupo.encanadores.map((encanador) => ({ grupo, encanador }))
    );

    const idsEletricistasComDadosNoMes = new Set(
      registrosEletrica
        .filter((r) => ehDoMesReferencia(r.data))
        .map((r) => r.eletricista_id)
    );

    const eletricistasParaExportar = eletricistasEletrica
      .filter((e) => idsEletricistasComDadosNoMes.has(e.id))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

    const montarResumoMensalHidraulicaPorEncanador = (grupo: GrupoHidraulicaExport, encanadorId: string) => {
      return grupo.tarefas
        .map((tarefa) => {
          const registrosTarefa = grupo.registros
            .filter((r) => !r.eh_diaria && r.encanador_id === encanadorId && r.tarefa_id === tarefa.id)
            .sort((a, b) => a.data.localeCompare(b.data));

          // Tarefa dividida entre varios encanadores: a finalizacao (dataFinal) precisa
          // considerar a metragem somada de todos, senao nunca some do mes/excel seguinte.
          const registrosTarefaTodos = grupo.registros
            .filter((r) => !r.eh_diaria && r.tarefa_id === tarefa.id)
            .sort((a, b) => a.data.localeCompare(b.data));

          const registrosNoMes = registrosTarefa.filter((r) => {
            return ehDoMesReferencia(r.data);
          });

          const metragemMes = registrosNoMes.reduce((acc, r) => acc + (r.metragem || 0), 0);

          const dataFinalManual = registrosTarefaTodos
            .map((r) => r.data_fim)
            .filter(Boolean)
            .sort((a, b) => (a as string).localeCompare(b as string))[0] || null;

          const percentual = tarefa.metragem_prevista > 0
            ? Math.min(100, (metragemMes / tarefa.metragem_prevista) * 100)
            : 0;

          const dataInicio = registrosTarefa.length > 0
            ? registrosTarefa.map((r) => r.data_inicio).sort((a, b) => a.localeCompare(b))[0]
            : null;
          // Usado so para decidir exibirNoMes: se o encanador da aba nao participou da
          // tarefa, dataInicio (acima) fica vazio e nao pode liberar a exibicao sozinho.
          const dataInicioTodos = registrosTarefaTodos.length > 0
            ? registrosTarefaTodos.map((r) => r.data_inicio).sort((a, b) => a.localeCompare(b))[0]
            : null;

          let dataFinal: string | null = null;
          if (dataFinalManual) {
            dataFinal = dataFinalManual;
          } else if (tarefa.metragem_prevista > 0) {
            let acumulado = 0;
            for (const registro of registrosTarefaTodos) {
              acumulado += (registro.metragem || 0);
              if (acumulado >= tarefa.metragem_prevista) {
                dataFinal = registro.data;
                break;
              }
            }
          }

          const aPagar = tarefa.metragem_prevista > 0
            ? Math.min(metragemMes, tarefa.metragem_prevista) * (tarefa.valor / tarefa.metragem_prevista)
            : 0;
          const dataInicioTodosIso = dataInicioTodos ? normalizarDataISO(dataInicioTodos) : '';
          const dataFinalIso = dataFinal ? normalizarDataISO(dataFinal) : '';
          const exibirNoMes = (() => {
            // So mostrar tarefas que esse encanador realmente executou.
            if (registrosTarefa.length === 0) {
              return false;
            }

            // Tarefa sem nenhum lancamento ainda nao deve aparecer no relatorio do mes.
            if (!dataInicioTodosIso) {
              return false;
            }

            if (dataInicioTodosIso > fimMesIso) {
              return false;
            }

            if (!dataFinalIso) {
              return true;
            }

            return dataFinalIso >= inicioMesIso;
          })();

          return {
            tarefa,
            percentual,
            dataInicio,
            dataFinal,
            metragemMes,
            aPagar,
            exibirNoMes,
          };
        })
        .filter((item) => item.exibirNoMes);
    };

    const montarResumoMensalEletricaPorEletricista = (eletricistaId: string) => {
      return tarefasEletrica
        .map((tarefa) => {
          const registrosTarefa = registrosEletrica
            .filter((r) => !r.eh_diaria && r.eletricista_id === eletricistaId && r.tarefa_id === tarefa.id)
            .sort((a, b) => a.data.localeCompare(b.data));
          // Mesma logica da hidraulica: finalizacao considera a metragem de todos os eletricistas da tarefa.
          const registrosTarefaTodos = registrosEletrica
            .filter((r) => !r.eh_diaria && r.tarefa_id === tarefa.id)
            .sort((a, b) => a.data.localeCompare(b.data));
          const registrosNoMes = registrosTarefa.filter((r) => ehDoMesReferencia(r.data));
          const metragemMes = registrosNoMes.reduce((acc, r) => acc + (r.metragem || 0), 0);
          const dataInicio = registrosTarefa.map((r) => r.data_inicio).sort((a, b) => a.localeCompare(b))[0] || null;
          const dataFinalManual = registrosTarefaTodos.map((r) => r.data_fim).filter(Boolean)
            .sort((a, b) => (a as string).localeCompare(b as string))[0] || null;
          const percentual = tarefa.metragem_prevista > 0
            ? Math.min(100, (metragemMes / tarefa.metragem_prevista) * 100)
            : 0;
          let dataFinal: string | null = dataFinalManual;
          if (!dataFinal && tarefa.metragem_prevista > 0) {
            let acumulado = 0;
            for (const registro of registrosTarefaTodos) {
              acumulado += registro.metragem || 0;
              if (acumulado >= tarefa.metragem_prevista) {
                dataFinal = registro.data;
                break;
              }
            }
          }

          return { tarefa, percentual, dataInicio, dataFinal, metragemMes, aPagar: tarefa.valor * (percentual / 100) };
        })
        .filter((item) => item.dataInicio && normalizarDataISO(item.dataInicio) <= fimMesIso
          && (!item.dataFinal || normalizarDataISO(item.dataFinal) >= inicioMesIso));
    };

    const wb = new ExcelJS.Workbook();
    wb.creator = 'GLog';
    const nomesAbasUsados = new Set<string>();
    const referenciasResumoPedreiros = new Map<string, string>();
    const referenciasResumoEncanadores = new Map<string, string>();
    const referenciasResumoEletricistas = new Map<string, string>();
    const escapeNomeAbaExcel = (nomeAba: string) => nomeAba.replace(/'/g, "''");

    const corCinzaEscuro = 'FF4B5563';
    const corCinzaMedio = 'FF6B7280';
    const corCinzaClaro = 'FFF3F4F6';
    const corVerdeClaro = 'FFE8F1E3';

    const bordaFina: Partial<ExcelJS.Borders> = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      right: { style: 'thin' },
      bottom: { style: 'thin' },
    };

    // Aba resumo para visão geral do mês
    const resumoLinhas: (string | number)[][] = [];
    resumoLinhas.push([
      `RESUMO DE PRODUÇÃO ${format(tabelaMes, 'MMMM/yyyy', { locale: ptBR }).toUpperCase()} - ${obraNome.toUpperCase()}`,
    ]);
    resumoLinhas.push([]);
    resumoLinhas.push(['TIPO', 'NOME', 'TOTAL A PAGAR (R$)']);

    let totalResumoPagar = 0;

    for (const pedreiro of pedreirosParaExportar) {
      const registrosPedreiroMes = registros.filter((r) => {
        const d = parseISO(r.data);
        return d >= inicioMes && d <= fimMes && r.pedreiroId === pedreiro.id;
      });

      const totalPagar = tarefas.reduce((acc, tarefa) => {
        const somaQuantidade = registrosPedreiroMes
          .filter((r) => r.tarefaId === tarefa.id)
          .reduce((s, r) => s + r.quantidade, 0);
        return acc + somaQuantidade * tarefa.valor;
      }, 0);

      totalResumoPagar += totalPagar;

      resumoLinhas.push(['PEDREIRO', pedreiro.nome, totalPagar]);
    }

    for (const { grupo, encanador } of colaboradoresHidraulicaParaExportar) {
      const resumoHidraulicaEncanador = montarResumoMensalHidraulicaPorEncanador(grupo, encanador.id);
      const registrosDiariasMes = grupo.registros.filter((registro) =>
        ehDoMesReferencia(registro.data) && registro.encanador_id === encanador.id && registro.eh_diaria
      );
      const totalDiarias = registrosDiariasMes.reduce((acc, registro) => {
        return acc + ((registro.valor ?? encanador.valor_diaria ?? 0) * (registro.fator_diaria || 1));
      }, 0);
      const totalPagar = resumoHidraulicaEncanador.reduce((acc, item) => acc + item.aPagar, totalDiarias);

      totalResumoPagar += totalPagar;
      resumoLinhas.push([grupo.tipoResumo, encanador.nome, totalPagar]);
    }

    for (const eletricista of eletricistasParaExportar) {
      const resumoEletricaEletricista = montarResumoMensalEletricaPorEletricista(eletricista.id);
      const registrosDiariasMes = registrosEletrica.filter((r) => ehDoMesReferencia(r.data)
        && r.eletricista_id === eletricista.id && r.eh_diaria);
      const totalProducao = resumoEletricaEletricista.reduce((acc, item) => acc + item.aPagar, 0);
      const totalDiarias = registrosDiariasMes.reduce((acc, r) => {
        return acc + ((r.valor ?? eletricista.valor_diaria) * (r.fator_diaria || 1));
      }, 0);
      const totalPagar = totalProducao + totalDiarias;

      totalResumoPagar += totalPagar;
      resumoLinhas.push(['ELETRICISTA', eletricista.nome, totalPagar]);
    }

    resumoLinhas.push(['', 'TOTAL GERAL', totalResumoPagar]);

    const wsResumo = wb.addWorksheet('RESUMO');
    resumoLinhas.forEach((row) => wsResumo.addRow(row));

    wsResumo.columns = [
      { width: 16 },
      { width: 28 },
      { width: 20 },
    ];
    wsResumo.mergeCells(1, 1, 1, 3);

    const tituloResumo = wsResumo.getCell(1, 1);
    tituloResumo.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
    tituloResumo.alignment = { horizontal: 'center', vertical: 'middle' };
    tituloResumo.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaEscuro } };

    for (let c = 1; c <= 3; c += 1) {
      const h = wsResumo.getCell(3, c);
      h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      h.alignment = { horizontal: 'center', vertical: 'middle' };
      h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaMedio } };
      h.border = bordaFina;
    }

    for (let r = 4; r <= wsResumo.rowCount; r += 1) {
      for (let c = 1; c <= 3; c += 1) {
        const cell = wsResumo.getCell(r, c);
        cell.border = bordaFina;
        if (r % 2 === 0) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaClaro } };
        }
      }
      wsResumo.getCell(r, 3).numFmt = '#,##0.00';
    }

    const ultimaResumo = wsResumo.rowCount;
    for (let c = 1; c <= 3; c += 1) {
      const cell = wsResumo.getCell(ultimaResumo, c);
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corVerdeClaro } };
      cell.border = bordaFina;
    }

    for (const pedreiro of pedreirosParaExportar) {
      const registrosPedreiroMes = registros.filter((r) => {
        const d = parseISO(r.data);
        return d >= inicioMes && d <= fimMes && r.pedreiroId === pedreiro.id;
      });
      const tarefasPedreiroNoMes = tarefas.filter((tarefa) => {
        return registrosPedreiroMes.some((registro) => registro.tarefaId === tarefa.id);
      });

      const linhas: (string | number)[][] = [];

      // Título principal e subtítulo
      linhas.push([
        `RELATÓRIO DE PRODUÇÃO EMPREITA ${format(tabelaMes, 'MMMM/yyyy', { locale: ptBR }).toUpperCase()} - ${obraNome.toUpperCase()}`,
      ]);
      linhas.push([pedreiro.nome.toUpperCase()]);
      linhas.push([]);

      // Cabeçalho no formato próximo ao seu Excel
      const headerBase = ['SERVIÇOS EXECUTADOS', 'VALOR COMBINADO'];
      const semanasHeader = semanas.map((s) => s.label.toUpperCase());
      linhas.push([...headerBase, ...semanasHeader, 'TOTAL METRAGEM', 'A PAGAR']);

      for (const tarefa of tarefasPedreiroNoMes) {
        const registrosTarefa = registrosPedreiroMes.filter((r) => r.tarefaId === tarefa.id);
        const valoresSemana = semanas.map((semana) => {
          return registrosTarefa
            .filter((r) => {
              const d = parseISO(r.data);
              return d >= semana.inicio && d <= semana.fim;
            })
            .reduce((acc, r) => acc + r.quantidade, 0);
        });

        linhas.push([
          tarefa.nome.toUpperCase(),
          tarefa.valor,
          ...valoresSemana.map((v) => (v > 0 ? v : null)),
          null,
          null,
        ]);
      }

      // Pavimento mais frequente por semana
      const pavimentosSemana = semanas.map((semana) => {
        const regs = registrosPedreiroMes.filter((r) => {
          const d = parseISO(r.data);
          return d >= semana.inicio && d <= semana.fim && r.pavimento;
        });
        if (regs.length === 0) return '';
        const freq: Record<string, number> = {};
        for (const r of regs) {
          const p = r.pavimento.trim();
          if (p) freq[p] = (freq[p] || 0) + 1;
        }
        return Object.entries(freq).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      });

      const totalGeralPagar = tarefasPedreiroNoMes.reduce((acc, tarefa) => {
        const somaQuantidade = registrosPedreiroMes
          .filter((r) => r.tarefaId === tarefa.id)
          .reduce((s, r) => s + r.quantidade, 0);
        return acc + somaQuantidade * tarefa.valor;
      }, 0);

      linhas.push([
        'PAVIMENTOS',
        '',
        ...pavimentosSemana,
        'Total',
        totalGeralPagar,
      ]);

      let nomeAba = normalizarNomeAba(pedreiro.nome);
      let idx = 2;
      while (nomesAbasUsados.has(nomeAba)) {
        nomeAba = `${normalizarNomeAba(pedreiro.nome).slice(0, 28)} ${idx}`;
        idx += 1;
      }
      nomesAbasUsados.add(nomeAba);

      const ws = wb.addWorksheet(nomeAba);
      linhas.forEach((row) => ws.addRow(row));

      const colServico = 1;
      const colValor = 2;
      const colSemanasInicio = 3;
      const colTotalMetragem = colSemanasInicio + semanas.length;
      const colApagar = colTotalMetragem + 1;
      const ultimaCol = colApagar;

      ws.mergeCells(1, 1, 1, ultimaCol);
      ws.mergeCells(2, 1, 2, ultimaCol);

      ws.columns = [
        { width: 30 },
        { width: 12 },
        ...semanas.map(() => ({ width: 14 })),
        { width: 14 },
        { width: 14 },
      ];

      const tituloCell = ws.getCell(1, 1);
      tituloCell.font = { bold: true, size: 13 };
      tituloCell.alignment = { horizontal: 'center', vertical: 'middle' };

      const pedreiroCell = ws.getCell(2, 1);
      pedreiroCell.font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
      pedreiroCell.alignment = { horizontal: 'center', vertical: 'middle' };
      pedreiroCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaEscuro } };

      for (let c = 1; c <= ultimaCol; c += 1) {
        const h = ws.getCell(4, c);
        h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        h.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaMedio } };
        h.border = bordaFina;
      }

      const inicioDados = 5;
  const fimDados = inicioDados + tarefasPedreiroNoMes.length - 1;
      for (let r = inicioDados; r <= fimDados; r += 1) {
        for (let c = 1; c <= ultimaCol; c += 1) {
          const cell = ws.getCell(r, c);
          cell.border = bordaFina;
          cell.alignment = { horizontal: c === colServico ? 'left' : 'center', vertical: 'middle' };
          if (r % 2 === 0) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaClaro } };
          }
        }

        ws.getCell(r, colValor).numFmt = '#,##0.00';
        for (let c = colSemanasInicio; c < colSemanasInicio + semanas.length; c += 1) {
          ws.getCell(r, c).numFmt = '#,##0.00';
        }

        const letraSemanaIni = ws.getColumn(colSemanasInicio).letter;
        const letraSemanaFim = ws.getColumn(colSemanasInicio + semanas.length - 1).letter;
        const letraTotal = ws.getColumn(colTotalMetragem).letter;
        const letraValor = ws.getColumn(colValor).letter;

        ws.getCell(r, colTotalMetragem).value = {
          formula: `IF(SUM(${letraSemanaIni}${r}:${letraSemanaFim}${r})=0,"",SUM(${letraSemanaIni}${r}:${letraSemanaFim}${r}))`,
        };
        ws.getCell(r, colTotalMetragem).numFmt = '#,##0.00';

        ws.getCell(r, colApagar).value = {
          formula: `IF(${letraTotal}${r}="","",${letraTotal}${r}*${letraValor}${r})`,
        };
        ws.getCell(r, colApagar).numFmt = '#,##0.00';

        // Coluna A PAGAR com fundo verde claro
        ws.getCell(r, colApagar).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corVerdeClaro } };
      }

      const rodapeRow = fimDados + 1;
      for (let c = 1; c <= ultimaCol; c += 1) {
        const cell = ws.getCell(rodapeRow, c);
        cell.border = bordaFina;
      }

      ws.getCell(rodapeRow, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaMedio } };
      ws.getCell(rodapeRow, 1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      ws.getCell(rodapeRow, 1).alignment = { horizontal: 'center' };

      ws.getCell(rodapeRow, colTotalMetragem).value = 'Total';
      ws.getCell(rodapeRow, colTotalMetragem).font = { bold: true };
      ws.getCell(rodapeRow, colTotalMetragem).alignment = { horizontal: 'center' };
      const letraApagar = ws.getColumn(colApagar).letter;
      ws.getCell(rodapeRow, colApagar).value = {
        formula: `IF(SUM(${letraApagar}${inicioDados}:${letraApagar}${fimDados})=0,"",SUM(${letraApagar}${inicioDados}:${letraApagar}${fimDados}))`,
      };
      ws.getCell(rodapeRow, colApagar).font = { bold: true };
      ws.getCell(rodapeRow, colApagar).numFmt = '#,##0.00';
      ws.getCell(rodapeRow, colApagar).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corVerdeClaro } };

      // Linha de altura para legibilidade
      ws.getRow(4).height = 46;
      ws.getRow(2).height = 28;

      referenciasResumoPedreiros.set(
        pedreiro.id,
        `'${escapeNomeAbaExcel(nomeAba)}'!${letraApagar}${rodapeRow}`
      );

      // Aba ja criada com nome final unico
    }

    for (const { grupo, encanador } of colaboradoresHidraulicaParaExportar) {
      const registrosDiariaNoMes = grupo.registros.filter((registro) =>
        ehDoMesReferencia(registro.data) && registro.encanador_id === encanador.id && registro.eh_diaria
      );

      const totalDiariasQuantidade = registrosDiariaNoMes.reduce((acc, r) => acc + (r.fator_diaria || 1), 0);
      const resumoHidraulica = montarResumoMensalHidraulicaPorEncanador(grupo, encanador.id).filter((item) => {
        return grupo.registros.some((registro) => {
          return ehDoMesReferencia(registro.data)
            && !registro.eh_diaria
            && registro.encanador_id === encanador.id
            && registro.tarefa_id === item.tarefa.id;
        });
      });

      const totalProducaoHidraulica = resumoHidraulica.reduce((acc, item) => acc + item.aPagar, 0);
      const totalDiarias = registrosDiariaNoMes.reduce((acc, r) => {
        const fator = r.fator_diaria || 1;
        return acc + ((r.valor ?? encanador.valor_diaria ?? 0) * fator);
      }, 0);
      const valorDiariaExibida = totalDiariasQuantidade > 0
        ? (totalDiarias / totalDiariasQuantidade)
        : (encanador.valor_diaria || 0);
      const totalAPagarHidraulica = totalProducaoHidraulica + totalDiarias;

      if (resumoHidraulica.length === 0 && totalAPagarHidraulica === 0) {
        continue;
      }

      const prefixoAba = grupo.paginaId ? grupo.nome : 'HID';
      let nomeAbaH = normalizarNomeAba(`${prefixoAba} ${encanador.nome}`);
      let idxH = 2;
      while (nomesAbasUsados.has(nomeAbaH)) {
        nomeAbaH = `${normalizarNomeAba(`${prefixoAba} ${encanador.nome}`).slice(0, 28)} ${idxH}`;
        idxH += 1;
      }
      nomesAbasUsados.add(nomeAbaH);

      const wsHidraulica = wb.addWorksheet(nomeAbaH);
      wsHidraulica.addRow([
        `RELATÓRIO DE PRODUÇÃO ${grupo.nome.toLocaleUpperCase('pt-BR')} ${format(tabelaMes, 'MMMM/yyyy', { locale: ptBR }).toUpperCase()} - ${obraNome.toUpperCase()}`,
      ]);
      wsHidraulica.addRow([encanador.nome.toUpperCase()]);
      wsHidraulica.addRow([]);
      wsHidraulica.addRow(['SERVIÇO', 'VALOR', '% NO MÊS', 'DIA DE INÍCIO', 'DIA DE FINAL', 'A PAGAR']);

      for (const item of resumoHidraulica) {
        wsHidraulica.addRow([
          item.tarefa.nome.toUpperCase(),
          item.tarefa.valor,
          item.percentual / 100,
          item.dataInicio ? format(parseISO(item.dataInicio), 'dd/MM/yyyy') : '-',
          item.dataFinal ? format(parseISO(item.dataFinal), 'dd/MM/yyyy') : '-',
          null,
        ]);
      }

      wsHidraulica.addRow(['TOTAL PRODUÇÃO', '', '', '', '', null]);
      wsHidraulica.addRow(['DIÁRIAS', valorDiariaExibida, totalDiariasQuantidade, '-', '-', null]);
      wsHidraulica.addRow([`TOTAL A PAGAR ${grupo.nome.toLocaleUpperCase('pt-BR')}`, '', '', '', '', null]);

      wsHidraulica.columns = [
        { width: 30 },
        { width: 14 },
        { width: 12 },
        { width: 16 },
        { width: 16 },
        { width: 14 },
      ];

      wsHidraulica.mergeCells(1, 1, 1, 6);
      wsHidraulica.mergeCells(2, 1, 2, 6);

      const tituloH = wsHidraulica.getCell(1, 1);
      tituloH.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
      tituloH.alignment = { horizontal: 'center', vertical: 'middle' };
      tituloH.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaEscuro } };

      const subtituloH = wsHidraulica.getCell(2, 1);
      subtituloH.font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
      subtituloH.alignment = { horizontal: 'center', vertical: 'middle' };
      subtituloH.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaEscuro } };

      for (let c = 1; c <= 6; c += 1) {
        const h = wsHidraulica.getCell(4, c);
        h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        h.alignment = { horizontal: 'center', vertical: 'middle' };
        h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaMedio } };
        h.border = bordaFina;
      }

      for (let r = 5; r <= wsHidraulica.rowCount; r += 1) {
        for (let c = 1; c <= 6; c += 1) {
          const cell = wsHidraulica.getCell(r, c);
          cell.border = bordaFina;
          cell.alignment = { horizontal: c === 1 ? 'left' : 'center', vertical: 'middle' };
          if (r % 2 === 0) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaClaro } };
          }
        }

        wsHidraulica.getCell(r, 2).numFmt = '#,##0.00';
        wsHidraulica.getCell(r, 3).numFmt = '0.00%';
        wsHidraulica.getCell(r, 6).numFmt = '#,##0.00';
      }

      const linhaTotalProducao = wsHidraulica.rowCount - 2;
      const linhaTotalDiarias = wsHidraulica.rowCount - 1;
      const ultimaLinhaH = wsHidraulica.rowCount;
      const linhaInicioDados = 5;
      const linhaFimDados = linhaInicioDados + resumoHidraulica.length - 1;

      for (let r = linhaInicioDados; r <= linhaFimDados; r += 1) {
        wsHidraulica.getCell(r, 6).value = {
          formula: `IF(OR(B${r}="",C${r}=""),0,B${r}*C${r})`,
        };
      }

      if (resumoHidraulica.length > 0) {
        wsHidraulica.getCell(linhaTotalProducao, 6).value = {
          formula: `SUM(F${linhaInicioDados}:F${linhaFimDados})`,
        };
      } else {
        wsHidraulica.getCell(linhaTotalProducao, 6).value = 0;
      }

      wsHidraulica.getCell(linhaTotalDiarias, 6).value = {
        formula: `IF(OR(B${linhaTotalDiarias}="",C${linhaTotalDiarias}=""),0,B${linhaTotalDiarias}*C${linhaTotalDiarias})`,
      };

      wsHidraulica.getCell(ultimaLinhaH, 6).value = {
        formula: `F${linhaTotalProducao}+F${linhaTotalDiarias}`,
      };

      wsHidraulica.getCell(linhaTotalDiarias, 1).alignment = { horizontal: 'left', vertical: 'middle' };
      wsHidraulica.getCell(linhaTotalDiarias, 2).numFmt = '#,##0.00';
      wsHidraulica.getCell(linhaTotalDiarias, 3).numFmt = '0.0';
      wsHidraulica.getCell(linhaTotalDiarias, 4).alignment = { horizontal: 'center', vertical: 'middle' };
      wsHidraulica.getCell(linhaTotalDiarias, 5).alignment = { horizontal: 'center', vertical: 'middle' };
      wsHidraulica.getCell(linhaTotalDiarias, 6).numFmt = '#,##0.00';

      for (let c = 1; c <= 6; c += 1) {
        const totalProdCell = wsHidraulica.getCell(linhaTotalProducao, c);
        totalProdCell.font = { bold: true };
        totalProdCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaClaro } };
        totalProdCell.border = bordaFina;

        const totalDiariasCell = wsHidraulica.getCell(linhaTotalDiarias, c);
        totalDiariasCell.font = { bold: true };
        totalDiariasCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF4D6' } };
        totalDiariasCell.border = bordaFina;

        const totalGeralCell = wsHidraulica.getCell(ultimaLinhaH, c);
        totalGeralCell.font = { bold: true };
        totalGeralCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corVerdeClaro } };
        totalGeralCell.border = bordaFina;
      }

      wsHidraulica.getRow(4).height = 34;
      wsHidraulica.getRow(2).height = 28;

      referenciasResumoEncanadores.set(
        `${grupo.paginaId || 'hidraulica'}:${encanador.id}`,
        `'${escapeNomeAbaExcel(nomeAbaH)}'!F${ultimaLinhaH}`
      );
    }

    for (const eletricista of eletricistasParaExportar) {
      const registrosDiariaNoMes = registrosEletrica.filter((r) => {
        return ehDoMesReferencia(r.data) && r.eletricista_id === eletricista.id && r.eh_diaria;
      });
      const resumoEletrica = montarResumoMensalEletricaPorEletricista(eletricista.id).filter((item) => {
        return registrosEletrica.some((registro) => ehDoMesReferencia(registro.data)
          && !registro.eh_diaria
          && registro.eletricista_id === eletricista.id
          && registro.tarefa_id === item.tarefa.id);
      });
      const totalDiariasQuantidade = registrosDiariaNoMes.reduce((acc, r) => acc + (r.fator_diaria || 1), 0);
      const totalDiarias = registrosDiariaNoMes.reduce((acc, r) => {
        return acc + ((r.valor ?? eletricista.valor_diaria) * (r.fator_diaria || 1));
      }, 0);
      const valorDiariaExibida = totalDiariasQuantidade > 0
        ? totalDiarias / totalDiariasQuantidade
        : eletricista.valor_diaria;

      let nomeAbaE = normalizarNomeAba(`ELE ${eletricista.nome}`);
      let idxE = 2;
      while (nomesAbasUsados.has(nomeAbaE)) {
        nomeAbaE = `${normalizarNomeAba(`ELE ${eletricista.nome}`).slice(0, 28)} ${idxE}`;
        idxE += 1;
      }
      nomesAbasUsados.add(nomeAbaE);

      const wsEletrica = wb.addWorksheet(nomeAbaE);
      wsEletrica.addRow([
        `RELATÓRIO DE PRODUÇÃO ELÉTRICA ${format(tabelaMes, 'MMMM/yyyy', { locale: ptBR }).toUpperCase()} - ${obraNome.toUpperCase()}`,
      ]);
      wsEletrica.addRow([eletricista.nome.toUpperCase()]);
      wsEletrica.addRow([]);
      wsEletrica.addRow(['SERVIÇO', 'VALOR', '% NO MÊS', 'DIA DE INÍCIO', 'DIA DE FINAL', 'A PAGAR']);

      for (const item of resumoEletrica) {
        wsEletrica.addRow([
          item.tarefa.nome.toUpperCase(),
          item.tarefa.valor,
          item.percentual / 100,
          item.dataInicio ? format(parseISO(item.dataInicio), 'dd/MM/yyyy') : '-',
          item.dataFinal ? format(parseISO(item.dataFinal), 'dd/MM/yyyy') : '-',
          null,
        ]);
      }

      wsEletrica.addRow(['TOTAL PRODUÇÃO', '', '', '', '', null]);
      wsEletrica.addRow(['DIÁRIAS', valorDiariaExibida, totalDiariasQuantidade, '-', '-', null]);
      wsEletrica.addRow(['TOTAL A PAGAR ELETRICISTA', '', '', '', '', null]);
      wsEletrica.columns = [
        { width: 30 }, { width: 14 }, { width: 12 }, { width: 16 },
        { width: 16 }, { width: 14 },
      ];
      wsEletrica.mergeCells(1, 1, 1, 6);
      wsEletrica.mergeCells(2, 1, 2, 6);

      const tituloE = wsEletrica.getCell(1, 1);
      tituloE.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
      tituloE.alignment = { horizontal: 'center', vertical: 'middle' };
      tituloE.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaEscuro } };
      const subtituloE = wsEletrica.getCell(2, 1);
      subtituloE.font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
      subtituloE.alignment = { horizontal: 'center', vertical: 'middle' };
      subtituloE.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaEscuro } };

      for (let c = 1; c <= 6; c += 1) {
        const header = wsEletrica.getCell(4, c);
        header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        header.alignment = { horizontal: 'center', vertical: 'middle' };
        header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaMedio } };
        header.border = bordaFina;
      }

      for (let r = 5; r <= wsEletrica.rowCount; r += 1) {
        for (let c = 1; c <= 6; c += 1) {
          const cell = wsEletrica.getCell(r, c);
          cell.border = bordaFina;
          cell.alignment = { horizontal: c === 1 ? 'left' : 'center', vertical: 'middle' };
          if (r % 2 === 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaClaro } };
        }
        wsEletrica.getCell(r, 2).numFmt = '#,##0.00';
        wsEletrica.getCell(r, 3).numFmt = '0.00%';
        wsEletrica.getCell(r, 6).numFmt = '#,##0.00';
      }

      const linhaTotalProducao = wsEletrica.rowCount - 2;
      const linhaTotalDiarias = wsEletrica.rowCount - 1;
      const ultimaLinhaE = wsEletrica.rowCount;
      const linhaInicioDados = 5;
      const linhaFimDados = linhaInicioDados + resumoEletrica.length - 1;
      for (let r = linhaInicioDados; r <= linhaFimDados; r += 1) {
        wsEletrica.getCell(r, 6).value = { formula: `IF(OR(B${r}="",C${r}=""),0,B${r}*C${r})` };
      }
      wsEletrica.getCell(linhaTotalProducao, 6).value = resumoEletrica.length > 0
        ? { formula: `SUM(F${linhaInicioDados}:F${linhaFimDados})` }
        : 0;
      wsEletrica.getCell(linhaTotalDiarias, 6).value = {
        formula: `IF(OR(B${linhaTotalDiarias}="",C${linhaTotalDiarias}=""),0,B${linhaTotalDiarias}*C${linhaTotalDiarias})`,
      };
      wsEletrica.getCell(ultimaLinhaE, 6).value = { formula: `F${linhaTotalProducao}+F${linhaTotalDiarias}` };

      wsEletrica.getCell(linhaTotalDiarias, 2).numFmt = '#,##0.00';
      wsEletrica.getCell(linhaTotalDiarias, 3).numFmt = '0.0';
      wsEletrica.getCell(linhaTotalDiarias, 6).numFmt = '#,##0.00';

      for (let c = 1; c <= 6; c += 1) {
        const totalProducaoCell = wsEletrica.getCell(linhaTotalProducao, c);
        totalProducaoCell.font = { bold: true };
        totalProducaoCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corCinzaClaro } };
        totalProducaoCell.border = bordaFina;
        const totalDiariasCell = wsEletrica.getCell(linhaTotalDiarias, c);
        totalDiariasCell.font = { bold: true };
        totalDiariasCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF4D6' } };
        totalDiariasCell.border = bordaFina;
        const totalGeralCell = wsEletrica.getCell(ultimaLinhaE, c);
        totalGeralCell.font = { bold: true };
        totalGeralCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: corVerdeClaro } };
        totalGeralCell.border = bordaFina;
      }

      wsEletrica.getRow(4).height = 34;
      wsEletrica.getRow(2).height = 28;
      referenciasResumoEletricistas.set(
        eletricista.id,
        `'${escapeNomeAbaExcel(nomeAbaE)}'!F${ultimaLinhaE}`
      );
    }

    const linhaInicioResumo = 4;
    pedreirosParaExportar.forEach((pedreiro, idx) => {
      const referencia = referenciasResumoPedreiros.get(pedreiro.id);
      if (!referencia) return;
      const linhaResumo = linhaInicioResumo + idx;
      wsResumo.getCell(linhaResumo, 3).value = { formula: referencia };
    });

    const linhaInicioEncanadoresResumo = linhaInicioResumo + pedreirosParaExportar.length;
    colaboradoresHidraulicaParaExportar.forEach(({ grupo, encanador }, idx) => {
      const referencia = referenciasResumoEncanadores.get(`${grupo.paginaId || 'hidraulica'}:${encanador.id}`);
      if (!referencia) return;
      const linhaResumo = linhaInicioEncanadoresResumo + idx;
      wsResumo.getCell(linhaResumo, 3).value = { formula: referencia };
    });

    const linhaInicioEletricistasResumo = linhaInicioEncanadoresResumo + colaboradoresHidraulicaParaExportar.length;
    eletricistasParaExportar.forEach((eletricista, idx) => {
      const referencia = referenciasResumoEletricistas.get(eletricista.id);
      if (!referencia) return;
      const linhaResumo = linhaInicioEletricistasResumo + idx;
      wsResumo.getCell(linhaResumo, 3).value = { formula: referencia };
    });

    const quantidadeLinhasResumo = pedreirosParaExportar.length
      + colaboradoresHidraulicaParaExportar.length
      + eletricistasParaExportar.length;
    const linhaTotalResumo = wsResumo.rowCount;
    if (quantidadeLinhasResumo > 0) {
      wsResumo.getCell(linhaTotalResumo, 3).value = {
        formula: `SUM(C${linhaInicioResumo}:C${linhaTotalResumo - 1})`,
      };
    } else {
      wsResumo.getCell(linhaTotalResumo, 3).value = 0;
    }

    const nomeArquivo = `producao_${obraNome.replace(/\s+/g, '_').toLowerCase()}_${format(tabelaMes, 'MM-yyyy')}.xlsx`;
    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = nomeArquivo;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);

    toast({
      title: 'Excel gerado',
      description: `Arquivo ${nomeArquivo} criado com abas de produção e resumo.`,
    });
  };

  if (loadingDados) {
    return (
      <div className="container mx-auto p-4">
        <Card className="p-6 flex items-center justify-center min-h-[220px]">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary"></div>
          <p className="ml-3 text-sm text-muted-foreground">Carregando dados de produção...</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="container mx-auto p-3 sm:p-4 space-y-4 sm:space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-start gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold">{paginaEmpreitaAtual?.nome || 'Produção'}</h1>
            <p className="text-sm text-muted-foreground">{obraNome}</p>
          </div>
          <Button
            className="h-9"
            variant={!paginaId ? 'default' : 'outline'}
            onClick={() => navigate(`/obras/${obraId}/producao`)}
          >
            Pedreiros
          </Button>
          {(!paginaHidraulica || !paginaHidraulica.arquivada) && (
            <div className="flex items-center rounded-md border">
              <Button
                className="h-9 border-0"
                variant="outline"
                onClick={() => navigate(`/obras/${obraId}/producao/hidraulica`)}
              >
                {paginaHidraulica?.nome || 'Hidráulica'}
              </Button>
              {paginaHidraulica && menuOpcoesPagina(paginaHidraulica)}
            </div>
          )}
          {(!paginaEletrica || !paginaEletrica.arquivada) && (
            <div className="flex items-center rounded-md border">
              <Button
                className="h-9 border-0"
                variant="outline"
                onClick={() => navigate(`/obras/${obraId}/producao/eletricidade`)}
              >
                {paginaEletrica?.nome || 'Elétrica'}
              </Button>
              {paginaEletrica && menuOpcoesPagina(paginaEletrica)}
            </div>
          )}
          {paginasEmpreitaPersonalizadasAtivas.map((pagina) => (
            <div key={pagina.id} className="flex items-center rounded-md border">
              <Button
                className="h-9 border-0"
                variant={paginaId === pagina.id ? 'default' : 'ghost'}
                onClick={() => navigate(`/obras/${obraId}/producao/empreita/${pagina.id}`)}
              >
                {pagina.nome}
              </Button>
              {menuOpcoesPagina(pagina)}
            </div>
          ))}
          <Button className="h-9" variant="outline" onClick={abrirNovaPaginaEmpreita}>
            <Plus className="mr-1 h-4 w-4" />
            Empreita
          </Button>
          {paginasEmpreitaArquivadas.length > 0 && (
            <Button className="h-9" variant="ghost" onClick={() => setShowPaginasArquivadasDialog(true)}>
              Páginas arquivadas ({paginasEmpreitaArquivadas.length})
            </Button>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <Button className="w-full sm:w-auto" variant="outline" onClick={() => void carregarDadosProducao()} disabled={loadingDados}>
            <RefreshCw className={`h-4 w-4 mr-2 ${loadingDados ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
          <Button className="w-full sm:w-auto" variant="outline" onClick={() => navigate(`/obras/${obraId}`)}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Voltar para obra
          </Button>
          <Button className="w-full sm:w-auto" variant="outline" onClick={() => setShowGerenciarPedreiros(true)}>
            <Users className="h-4 w-4 mr-2" />
            Gerenciar pedreiros
          </Button>
          <Button className="w-full sm:w-auto" variant="outline" onClick={() => setShowGerenciarTarefas(true)}>
            <ClipboardList className="h-4 w-4 mr-2" />
            Gerenciar tarefas
          </Button>
        </div>
      </div>

      <Card className="p-4 md:p-6">
        <div className="mb-3">
          <p className="text-sm text-muted-foreground">
            Clique em um dia do calendário para lançar produção.
          </p>
        </div>

        <div className="w-full flex justify-center">
          <Calendar
            locale="pt-BR"
            className="producao-calendar"
            onClickDay={handleAbrirLancamento}
            onActiveStartDateChange={({ activeStartDate }) => {
              if (!activeStartDate) {
                return;
              }

              setTabelaMes(new Date(activeStartDate.getFullYear(), activeStartDate.getMonth(), 1));
            }}
            tileClassName={tileClassName}
          />
        </div>
      </Card>

      <Card className="p-4 md:p-6 space-y-4">
        {/* Cabeçalho estilo Excel */}
        <div className="border rounded-lg overflow-hidden">
          <div className="bg-gray-700 text-white text-center py-2 px-4">
            <p className="font-bold text-sm md:text-base uppercase tracking-wide">
              Relatório de Produção Empreita{' '}
              {format(tabelaMes, "MMMM/yyyy", { locale: ptBR }).toUpperCase()}{' - '}
              {obraNome.toUpperCase()}
            </p>
          </div>
          <div className="bg-gray-200 text-center py-2 px-4">
            <p className="font-bold text-lg uppercase tracking-widest">{tabelaTitulo}</p>
          </div>
        </div>

        {/* Controles de navegação */}
        <div className="flex flex-col gap-3 sm:items-center sm:justify-between lg:flex-row">
          {/* Mês */}
          <div className="flex items-center justify-between sm:justify-start gap-2">
            <Button variant="outline" size="icon" onClick={irMesAnterior}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="font-semibold text-sm min-w-[8.5rem] sm:min-w-[10rem] text-center capitalize">
              {format(tabelaMes, "MMMM 'de' yyyy", { locale: ptBR })}
            </span>
            <Button variant="outline" size="icon" onClick={irProximoMes}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          {/* Pedreiro */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Button variant="outline" size="icon" onClick={irPedreiroAnterior} disabled={pedreirosTabelaDisponiveis.length === 0}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Select value={tabelaPedreiroId} onValueChange={setTabelaPedreiroId}>
              <SelectTrigger className="w-full sm:w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Toda a equipe</SelectItem>
                {pedreirosTabelaDisponiveis.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.nome}{!p.ativo ? ' (histórico)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="outline" size="icon" onClick={irProximoPedreiro} disabled={pedreirosTabelaDisponiveis.length === 0}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Tabela */}
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-xs sm:text-sm border-collapse whitespace-nowrap">
            <thead>
              <tr className="bg-gray-600 text-white">
                <th className="px-2 sm:px-3 py-2 text-left font-bold uppercase text-[11px] sm:text-xs min-w-[150px] sm:min-w-[180px] border border-gray-500">Serviços executados</th>
                <th className="px-2 sm:px-3 py-2 text-center font-bold uppercase text-[11px] sm:text-xs min-w-[100px] sm:min-w-[110px] border border-gray-500">Valor combinado</th>
                {semanasDoMes.map((semana) => (
                  <th key={semana.id} className="px-2 sm:px-3 py-2 text-center font-bold uppercase text-[11px] sm:text-xs min-w-[90px] sm:min-w-[100px] border border-gray-500">
                    {semana.label}
                  </th>
                ))}
                <th className="px-2 sm:px-3 py-2 text-center font-bold uppercase text-[11px] sm:text-xs min-w-[110px] sm:min-w-[120px] border border-gray-500">Total metragem</th>
                <th className="px-2 sm:px-3 py-2 text-center font-bold uppercase text-[11px] sm:text-xs min-w-[110px] sm:min-w-[120px] border border-gray-500">A pagar</th>
              </tr>
            </thead>
            <tbody>
              {resumoPorTarefa.length === 0 ? (
                <tr>
                  <td colSpan={semanasDoMes.length + 4} className="text-center text-muted-foreground py-10">
                    Cadastre tarefas para começar a montar a planilha.
                  </td>
                </tr>
              ) : (
                resumoPorTarefa.map((item, rowIdx) => (
                  <tr
                    key={item.tarefa.id}
                    className={rowIdx % 2 === 0 ? 'bg-white' : 'bg-gray-50'}
                  >
                    <td className="px-2 sm:px-3 py-2 font-semibold uppercase text-[11px] sm:text-xs border border-gray-200">{item.tarefa.nome}</td>
                    <td className="px-2 sm:px-3 py-2 text-center text-[11px] sm:text-xs border border-gray-200">
                      R$ {item.tarefa.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                    </td>
                    {item.valoresSemana.map((valor, index) => (
                      <td
                        key={`${item.tarefa.id}-semana-${index}`}
                        className={`px-2 sm:px-3 py-2 text-center font-semibold text-[11px] sm:text-xs border border-gray-200 ${
                          valor > 0 ? 'bg-green-50 text-green-800' : ''
                        }`}
                      >
                        {valor > 0 ? formatQuantidade(valor) : ''}
                      </td>
                    ))}
                    <td className="px-2 sm:px-3 py-2 text-center font-bold text-xs sm:text-sm border border-gray-200 bg-gray-100">
                      {item.totalQuantidade > 0 ? formatQuantidade(item.totalQuantidade) : '0'}
                    </td>
                    <td className="px-2 sm:px-3 py-2 text-center font-bold text-xs sm:text-sm border border-gray-200 bg-gray-100">
                      {item.totalPagar > 0 ? formatCurrency(item.totalPagar) : 'R$ -'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {resumoPorTarefa.length > 0 && (
              <tfoot>
                <tr className="bg-gray-700 text-white">
                  <td className="px-2 sm:px-3 py-2 text-center font-bold uppercase text-[11px] sm:text-xs border border-gray-500">Pavimentos</td>
                  <td className="px-2 sm:px-3 py-2 text-center font-bold uppercase text-[11px] sm:text-xs border border-gray-500"></td>
                  {pavimentoPorSemana.map((pav, idx) => (
                    <td key={idx} className="px-2 sm:px-3 py-2 text-center font-bold uppercase text-[11px] sm:text-xs border border-gray-500">
                      {pav || '-'}
                    </td>
                  ))}
                  <td className="px-2 sm:px-3 py-2 text-center font-bold text-xs sm:text-sm border border-gray-500">Total</td>
                  <td className="px-2 sm:px-3 py-2 text-center font-bold text-xs sm:text-sm border border-gray-500">{formatCurrency(totalGeralPagar)}</td>
                </tr>
                <tr className="bg-gray-100">
                  <td className="px-2 sm:px-3 py-2 text-center font-bold uppercase text-[11px] sm:text-xs border border-gray-300">Totais semana (R$)</td>
                  <td className="px-2 sm:px-3 py-2 text-center font-bold text-[11px] sm:text-xs border border-gray-300">-</td>
                  {totaisPagarPorSemana.map((totalSemana, idx) => (
                    <td key={`total-semana-${idx}`} className="px-2 sm:px-3 py-2 text-center font-bold text-[11px] sm:text-xs border border-gray-300">
                      {totalSemana > 0 ? formatCurrency(totalSemana) : 'R$ -'}
                    </td>
                  ))}
                  <td className="px-2 sm:px-3 py-2 text-center font-bold text-xs sm:text-sm border border-gray-300">-</td>
                  <td className="px-2 sm:px-3 py-2 text-center font-bold text-xs sm:text-sm border border-gray-300">
                    {totalGeralPagar > 0 ? formatCurrency(totalGeralPagar) : 'R$ -'}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        <div className="flex justify-end pt-2">
          <Button className="w-full sm:w-auto" onClick={handleExportarExcelMensal}>
            <FileSpreadsheet className="h-4 w-4 mr-2" />
            Gerar Excel
          </Button>
        </div>
      </Card>

      <Card className="p-4 md:p-6">
        <div className="flex flex-col gap-3 mb-4">
          <h3 className="text-base md:text-lg font-semibold">
            {visualizacaoResumoProducao === 'calendario' ? 'Calendário de Produção' : 'Produção diária em lista'}
          </h3>
          <p className="text-sm text-gray-500">
            Selecione um pedreiro e alterne entre o calendário e a lista com todos os dias do mês.
          </p>
        </div>

        <div className="space-y-4">
          {pedreirosResumoDisponiveis.length === 0 && (
            <div className="text-sm text-gray-500 border rounded-lg p-4">
              Nenhum pedreiro com produção no mês exibido.
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="w-full sm:max-w-sm">
              <Select
                value={pedreiroResumoSelecionadoId}
                onValueChange={(valor) => {
                  setPedreiroResumoSelecionadoId(valor);
                  setDataResumoSelecionada(null);
                }}
                disabled={pedreirosResumoDisponiveis.length === 0}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecione um pedreiro" />
                </SelectTrigger>
                <SelectContent>
                  {pedreirosResumoDisponiveis.map((pedreiro) => (
                    <SelectItem key={pedreiro.id} value={pedreiro.id}>
                      {pedreiro.nome}{!pedreiro.ativo ? ' (histórico)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:flex sm:w-auto">
              <div className="col-span-2 grid grid-cols-2 rounded-md border p-1 sm:col-span-1">
                <Button
                  type="button"
                  size="sm"
                  variant={visualizacaoResumoProducao === 'calendario' ? 'default' : 'ghost'}
                  aria-pressed={visualizacaoResumoProducao === 'calendario'}
                  onClick={() => setVisualizacaoResumoProducao('calendario')}
                >
                  <CalendarDays className="mr-2 h-4 w-4" />
                  Calendário
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={visualizacaoResumoProducao === 'lista' ? 'default' : 'ghost'}
                  aria-pressed={visualizacaoResumoProducao === 'lista'}
                  onClick={() => setVisualizacaoResumoProducao('lista')}
                >
                  <List className="mr-2 h-4 w-4" />
                  Lista
                </Button>
              </div>
              <Button
                variant="outline"
                onClick={handleGerarPdfMensalPedreiro}
                disabled={!pedreiroResumoSelecionadoId || pedreirosResumoDisponiveis.length === 0}
                className="col-span-2 w-full sm:col-span-1 sm:w-auto"
                title={pedreirosResumoDisponiveis.length === 0 ? 'Sem produção no mês para gerar PDF' : 'Gerar PDF mensal'}
              >
                <FileText className="h-4 w-4 mr-2" />
                {pedreirosResumoDisponiveis.length === 0 ? 'PDF indisponível' : 'PDF'}
              </Button>
            </div>
          </div>

          <div className="border rounded-lg p-4 space-y-3">
            <p className="text-sm text-gray-600">
              {pedreiroResumoSelecionadoNome
                ? `Pedreiro selecionado: ${pedreiroResumoSelecionadoNome}`
                : 'Selecione um pedreiro'}
            </p>
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-gray-500 capitalize">
                Mês exibido: {format(mesResumoAtivo, "MMMM 'de' yyyy", { locale: ptBR })}
              </p>
              {visualizacaoResumoProducao === 'lista' && (
                <div className="flex gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Mês anterior"
                    onClick={() => {
                      setMesResumoAtivo(subMonths(mesResumoAtivo, 1));
                      setDataResumoSelecionada(null);
                    }}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Próximo mês"
                    onClick={() => {
                      setMesResumoAtivo(addMonths(mesResumoAtivo, 1));
                      setDataResumoSelecionada(null);
                    }}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>

            {visualizacaoResumoProducao === 'calendario' ? (
              <>
                <div className="flex flex-wrap items-center gap-4 text-xs text-gray-600">
                  <span className="inline-flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-primary" />
                    Produção
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-orange-400" />
                    Feriado
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
                    Falta
                  </span>
                </div>
                <div className="flex justify-center overflow-x-auto">
                  <Calendar
                    locale="pt-BR"
                    activeStartDate={mesResumoAtivo}
                    value={dataResumoSelecionada}
                    className="producao-calendar"
                    onClickDay={setDataResumoSelecionada}
                    onActiveStartDateChange={({ activeStartDate }) => {
                      if (!activeStartDate) {
                        return;
                      }

                      setMesResumoAtivo(new Date(activeStartDate.getFullYear(), activeStartDate.getMonth(), 1));
                    }}
                    tileClassName={tileClassNameResumoProducao}
                  />
                </div>
                {!dataResumoSelecionada ? (
                  <p className="text-sm text-gray-500">Clique em um dia do calendário para ver a produção.</p>
                ) : registrosResumoDataSelecionada.length === 0 ? (
                  <p className="text-sm text-gray-500">
                    Sem produção para {pedreiroResumoSelecionadoNome} em {format(dataResumoSelecionada, 'dd/MM/yyyy')}.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <p className="font-medium text-sm md:text-base">
                        Produção de {format(dataResumoSelecionada, 'dd/MM/yyyy')}
                      </p>
                      <p className="text-sm text-gray-600">
                        Total do dia: {totalQuantidadeResumoDiaSelecionado.toLocaleString('pt-BR')}
                      </p>
                    </div>

                    <div className="space-y-2">
                      {registrosResumoDataSelecionada.map((registro) => (
                        <div key={registro.id} className="rounded-md border p-3 bg-gray-50">
                          <p className="text-sm font-medium">
                            {tarefasProducaoPorId[registro.tarefaId] || 'Serviço não identificado'}
                          </p>
                          <p className="text-sm text-gray-600">
                            Quantidade: {registro.quantidade.toLocaleString('pt-BR')}
                          </p>
                          {registro.pavimento && (
                            <p className="text-xs text-gray-500">Pavimento: {registro.pavimento}</p>
                          )}
                          {registro.observacao && (
                            <p className="text-xs text-gray-500">Obs: {registro.observacao}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-2">
                {diasResumoProducao.map((dia) => {
                  const status = !pedreiroResumoSelecionadoId
                    ? 'Selecione um pedreiro'
                    : dia.ehFalta
                      ? 'Falta'
                      : dia.ehFeriado
                        ? 'Feriado'
                        : dia.registros.length > 0
                          ? 'Produção'
                          : 'Sem produção';
                  const classeStatus = dia.ehFalta
                    ? 'bg-red-100 text-red-700'
                    : dia.ehFeriado
                      ? 'bg-orange-100 text-orange-700'
                      : dia.registros.length > 0
                        ? 'bg-primary/10 text-primary'
                        : 'bg-gray-100 text-gray-600';

                  return (
                    <div key={dia.dataStr} className="rounded-md border p-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <p className="font-medium capitalize">
                          {format(dia.data, "EEEE, dd 'de' MMMM", { locale: ptBR })}
                        </p>
                        <div className="flex items-center gap-3">
                          <span className={`rounded-full px-2 py-1 text-xs font-medium ${classeStatus}`}>
                            {status}
                          </span>
                          {pedreiroResumoSelecionadoId && dia.registros.length > 0 && (
                            <span className="text-sm text-gray-600">
                              Total: {dia.totalQuantidade.toLocaleString('pt-BR')}
                            </span>
                          )}
                        </div>
                      </div>

                      {!pedreiroResumoSelecionadoId ? (
                        <p className="mt-2 text-sm text-gray-500">Selecione um pedreiro para ver os lançamentos.</p>
                      ) : dia.registros.length === 0 ? (
                        <p className="mt-2 text-sm text-gray-500">Sem produção registrada neste dia.</p>
                      ) : (
                        <div className="mt-3 space-y-2">
                          {dia.registros.map((registro) => (
                            <div key={registro.id} className="rounded-md bg-gray-50 p-3">
                              {isRegistroFalta(registro) ? (
                                <>
                                  <p className="text-sm font-medium">Falta</p>
                                  {getMotivoFalta(registro.observacao || '') && (
                                    <p className="text-xs text-gray-500">
                                      Motivo: {getMotivoFalta(registro.observacao || '')}
                                    </p>
                                  )}
                                </>
                              ) : (
                                <>
                                  <p className="text-sm font-medium">
                                    {tarefasProducaoPorId[registro.tarefaId] || 'Serviço não identificado'}
                                  </p>
                                  <p className="text-sm text-gray-600">
                                    Quantidade: {registro.quantidade.toLocaleString('pt-BR')}
                                  </p>
                                  {registro.pavimento && (
                                    <p className="text-xs text-gray-500">Pavimento: {registro.pavimento}</p>
                                  )}
                                  {registro.observacao && (
                                    <p className="text-xs text-gray-500">Obs: {registro.observacao}</p>
                                  )}
                                </>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </Card>

      <Dialog
        open={showPaginaDialog}
        onOpenChange={(open) => {
          setShowPaginaDialog(open);
          if (!open) {
            setPaginaEmEdicao(null);
            setNomePagina('');
          }
        }}
      >
        <DialogContent className="w-[95vw] max-w-md">
          <DialogHeader>
            <DialogTitle>{paginaEmEdicao ? 'Renomear página' : 'Nova página de empreita'}</DialogTitle>
            <DialogDescription>
              {paginaEmEdicao
                ? 'A alteração do nome não modifica os registros de produção.'
                : 'A página terá seus próprios pedreiros, tarefas e registros.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="nome-pagina-empreita">Nome da página</Label>
              <Input
                id="nome-pagina-empreita"
                autoFocus
                value={nomePagina}
                onChange={(event) => setNomePagina(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void handleSalvarPaginaEmpreita();
                  }
                }}
                maxLength={80}
                placeholder="Ex.: Alvenaria do bloco B"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowPaginaDialog(false)} disabled={salvandoPagina}>
                Cancelar
              </Button>
              <Button onClick={() => void handleSalvarPaginaEmpreita()} disabled={salvandoPagina}>
                {salvandoPagina ? 'Salvando...' : paginaEmEdicao ? 'Salvar nome' : 'Criar página'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={paginaParaArquivar !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPaginaParaArquivar(null);
          }
        }}
      >
        <DialogContent className="w-[95vw] max-w-md">
          <DialogHeader>
            <DialogTitle>Arquivar página?</DialogTitle>
            <DialogDescription>
              A página {paginaParaArquivar?.nome ? `"${paginaParaArquivar.nome}"` : ''} será ocultada.
              Os dados associados serão preservados e poderão ser restaurados.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPaginaParaArquivar(null)}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={() => void handleArquivarPaginaEmpreita()}>
              Arquivar página
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showPaginasArquivadasDialog} onOpenChange={setShowPaginasArquivadasDialog}>
        <DialogContent className="w-[95vw] max-w-lg">
          <DialogHeader>
            <DialogTitle>Páginas arquivadas</DialogTitle>
            <DialogDescription>
              Restaurar uma página volta a mostrá-la com todo o histórico preservado.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-2 overflow-y-auto">
            {paginasEmpreitaArquivadas.map((pagina) => (
              <div key={pagina.id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                <span className="min-w-0 break-words">{pagina.nome}</span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleRestaurarPaginaEmpreita(pagina)}
                >
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Restaurar
                </Button>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showGerenciarPedreiros} onOpenChange={setShowGerenciarPedreiros}>
        <DialogContent className="w-[95vw] max-w-lg h-[86vh] sm:h-[88vh] max-h-[92vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>Gerenciar pedreiros</DialogTitle>
            <DialogDescription className="sr-only">
              Cadastro e manutenção da lista de pedreiros da obra.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 min-h-0 flex-1 flex flex-col">
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                placeholder="Nome do pedreiro"
                value={novoPedreiro}
                onChange={(e) => setNovoPedreiro(e.target.value)}
              />
              <Button className="w-full sm:w-auto" type="button" onClick={handleAdicionarPedreiro}>
                <Plus className="h-4 w-4 mr-2" />
                Adicionar
              </Button>
            </div>

            <div className="space-y-2 overflow-y-auto pr-1 min-h-0 flex-1">
              {pedreirosAtivos.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum pedreiro cadastrado.</p>
              ) : (
                pedreirosAtivos.map((pedreiro) =>
                  editandoPedreiro?.id === pedreiro.id ? (
                    <div key={pedreiro.id} className="flex items-center gap-2 border rounded-md px-3 py-2 bg-blue-50">
                      <Input
                        autoFocus
                        value={editandoPedreiro.nome}
                        onChange={(e) => setEditandoPedreiro({ ...editandoPedreiro, nome: e.target.value })}
                        onKeyDown={(e) => { if (e.key === 'Enter') handleSalvarEdicaoPedreiro(); if (e.key === 'Escape') setEditandoPedreiro(null); }}
                        className="h-8"
                      />
                      <Button variant="ghost" size="icon" onClick={handleSalvarEdicaoPedreiro}>
                        <Check className="h-4 w-4 text-green-600" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => setEditandoPedreiro(null)}>
                        <X className="h-4 w-4 text-gray-500" />
                      </Button>
                    </div>
                  ) : (
                    <div key={pedreiro.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border rounded-md px-3 py-2">
                      <span className="break-words">
                        {pedreiro.nome}
                      </span>
                      <div className="flex gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setEditandoPedreiro({ id: pedreiro.id, nome: pedreiro.nome })}
                        >
                          <Pencil className="h-4 w-4 text-blue-500" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleExcluirPedreiro(pedreiro.id)}
                          title="Excluir da lista"
                        >
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      </div>
                    </div>
                  )
                )
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showGerenciarTarefas} onOpenChange={setShowGerenciarTarefas}>
        <DialogContent className="w-[95vw] max-w-2xl h-[86vh] sm:h-[88vh] max-h-[92vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>Gerenciar tarefas</DialogTitle>
            <DialogDescription className="sr-only">
              Cadastro e ordenação de tarefas de produção da obra.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 min-h-0 flex-1 flex flex-col">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px_auto] gap-2">
              <Input
                placeholder="Nome da tarefa"
                value={novaTarefa}
                onChange={(e) => setNovaTarefa(e.target.value)}
              />
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder="Valor R$"
                value={novoValorTarefa}
                onChange={(e) => setNovoValorTarefa(e.target.value)}
              />
              <Button type="button" onClick={handleAdicionarTarefa}>
                <Plus className="h-4 w-4 mr-2" />
                Adicionar
              </Button>
            </div>

            <div className="space-y-2 overflow-y-auto pr-1 min-h-0 flex-1">
              {tarefas.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhuma tarefa cadastrada.</p>
              ) : (
                tarefas.map((tarefa, index) =>
                  editandoTarefa?.id === tarefa.id ? (
                    <div key={tarefa.id} className="flex items-center gap-2 border rounded-md px-3 py-2 bg-blue-50">
                      <Input
                        autoFocus
                        value={editandoTarefa.nome}
                        onChange={(e) => setEditandoTarefa({ ...editandoTarefa, nome: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSalvarEdicaoTarefa();
                          if (e.key === 'Escape') setEditandoTarefa(null);
                        }}
                        className="h-8 flex-1"
                        placeholder="Nome"
                      />
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={editandoTarefa.valor}
                        onChange={(e) => setEditandoTarefa({ ...editandoTarefa, valor: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSalvarEdicaoTarefa();
                          if (e.key === 'Escape') setEditandoTarefa(null);
                        }}
                        className="h-8 w-28"
                        placeholder="R$"
                      />
                      <Button variant="ghost" size="icon" onClick={handleSalvarEdicaoTarefa}>
                        <Check className="h-4 w-4 text-green-600" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => setEditandoTarefa(null)}>
                        <X className="h-4 w-4 text-gray-500" />
                      </Button>
                    </div>
                  ) : (
                    <div key={tarefa.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border rounded-md px-3 py-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="flex flex-col gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6"
                            onClick={() => handleMoverTarefa(tarefa.id, 'up')}
                            disabled={index === 0}
                          >
                            <ArrowUp className="h-3 w-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6"
                            onClick={() => handleMoverTarefa(tarefa.id, 'down')}
                            disabled={index === tarefas.length - 1}
                          >
                            <ArrowDown className="h-3 w-3" />
                          </Button>
                        </div>

                        <div className="min-w-0">
                          <p className="text-xs text-muted-foreground">Posição {index + 1}</p>
                          <p className="font-medium break-words">{tarefa.nome}</p>
                          <p className="text-sm text-muted-foreground">{formatCurrency(tarefa.valor)}</p>
                        </div>
                      </div>

                      <div className="flex gap-1 self-end sm:self-auto">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setEditandoTarefa({ id: tarefa.id, nome: tarefa.nome, valor: String(tarefa.valor) })}
                        >
                          <Pencil className="h-4 w-4 text-blue-500" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => handleExcluirTarefa(tarefa.id)}>
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      </div>
                    </div>
                  )
                )
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showLancarDialog} onOpenChange={setShowLancarDialog}>
        <DialogContent className="w-[95vw] max-w-2xl h-[86vh] sm:h-[88vh] max-h-[92vh] overflow-y-hidden flex flex-col">
          <DialogHeader className="pr-7">
            <DialogDescription className="sr-only">
              Formulário para lançar produção diária dos pedreiros da obra.
            </DialogDescription>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <DialogTitle>
                  Lançar produção - {selectedDate ? format(selectedDate, "EEEE, dd 'de' MMMM 'de' yyyy", { locale: ptBR }) : ''}
                </DialogTitle>
                <div className="flex items-center gap-2">
                  <input
                    id="feriado-header"
                    type="checkbox"
                    checked={formEhFeriado}
                    onChange={(e) => setFormEhFeriado(e.target.checked)}
                    className="h-4 w-4 cursor-pointer"
                  />
                  <Label htmlFor="feriado-header" className="cursor-pointer text-xs font-medium">
                    Feriado
                  </Label>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[11px] text-muted-foreground"
                onClick={handleGerarPdfDiario}
              >
                <FileText className="h-3.5 w-3.5 mr-1" />
                PDF
              </Button>
            </div>
          </DialogHeader>

          {pedreirosAtivos.length === 0 || tarefas.length === 0 ? (
            <div className="space-y-3 min-h-0 flex-1 overflow-y-auto pr-1">
              <p className="text-sm text-muted-foreground">
                Para lançar produção, primeiro cadastre pelo menos 1 pedreiro e 1 tarefa.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setShowGerenciarPedreiros(true)}>
                  Gerenciar pedreiros
                </Button>
                <Button variant="outline" onClick={() => setShowGerenciarTarefas(true)}>
                  Gerenciar tarefas
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4 min-h-0 flex-1 overflow-y-auto overflow-x-hidden pr-1">
              {!formEhFeriado && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label>Pedreiro</Label>
                    <Select value={formPedreiroId} onValueChange={setFormPedreiroId}>
                      <SelectTrigger>
                        <SelectValue placeholder="Selecione" />
                      </SelectTrigger>
                      <SelectContent>
                        {pedreirosAtivos.map((pedreiro) => (
                          <SelectItem
                            key={pedreiro.id}
                            value={pedreiro.id}
                            className={pedreirosComLancamentoNaData.has(pedreiro.id)
                              ? 'font-semibold text-green-600 focus:text-green-600'
                              : ''}
                          >
                            {pedreiro.nome}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Nomes em verde indicam pedreiros já lançados nesta data.
                    </p>
                  </div>

                  <div className="sm:col-span-2 flex items-center gap-2 rounded-md border p-2 bg-muted/30">
                    <input
                      id="faltou-pedreiro"
                      type="checkbox"
                      checked={formPedreiroFaltou}
                      onChange={(e) => setFormPedreiroFaltou(e.target.checked)}
                      className="h-4 w-4"
                    />
                    <Label htmlFor="faltou-pedreiro" className="cursor-pointer">
                      Falta
                    </Label>
                  </div>

                  {!formPedreiroFaltou && (
                    <>
                      <div>
                        <Label>Serviço</Label>
                        <Select value={formTarefaId} onValueChange={setFormTarefaId}>
                          <SelectTrigger>
                            <SelectValue placeholder="Selecione" />
                          </SelectTrigger>
                          <SelectContent>
                            {tarefasAlfabeticas.map((tarefa) => (
                              <SelectItem key={tarefa.id} value={tarefa.id}>
                                {tarefa.nome}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div>
                        <Label>Quantidade</Label>
                        <Input
                          type="text"
                          inputMode="text"
                          value={formQuantidade}
                          onChange={(e) => setFormQuantidade(e.target.value)}
                          onBlur={handleResolverFormulaQuantidadeForm}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleResolverFormulaQuantidadeForm();
                            }
                          }}
                          placeholder="Ex.: 12,5 ou =2,3*6*2+8,6*2*5"
                        />
                      </div>

                      <div>
                        <Label>Pavimento</Label>
                        <Input
                          value={formPavimento}
                          onChange={(e) => setFormPavimento(e.target.value)}
                          placeholder="Ex.: Térreo, S2, 1º andar"
                        />
                      </div>
                    </>
                  )}

                  <div className="sm:col-span-2">
                    <Label>{formPedreiroFaltou ? 'Motivo da falta (opcional)' : 'Observação'}</Label>
                    <Input
                      value={formObservacao}
                      onChange={(e) => setFormObservacao(e.target.value)}
                      placeholder={formPedreiroFaltou ? 'Ex.: Atestado médico' : 'Ex.: Chapisco parede externa bloco A'}
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2">
                {formEhFeriado && (
                  <Button className="w-full sm:w-auto" variant="outline" onClick={handleSalvarFeriado}>
                    {isFeriado(selectedDate || new Date()) ? 'Remover feriado' : 'Marcar como feriado'}
                  </Button>
                )}
                {!formEhFeriado && (
                  <Button className="w-full sm:w-auto" onClick={handleSalvarLancamento}>Salvar lançamento</Button>
                )}
              </div>

              <div className="border-t pt-4 min-h-0 flex flex-col">
                <h3 className="font-semibold mb-3">Lançamentos do dia</h3>
                <div className="space-y-2 min-h-0 max-h-56 overflow-y-auto pr-1">
                  {registrosDataSelecionada.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nenhum lançamento nesta data.</p>
                  ) : (
                    registrosDataSelecionada.map((registro) => {
                      const pedreiro = pedreiros.find((p) => p.id === registro.pedreiroId);
                      const tarefa = tarefas.find((t) => t.id === registro.tarefaId);
                      const pedreirosDisponiveisEdicao = pedreiros.filter(
                        (p) => p.ativo || p.id === editandoRegistro?.pedreiroId
                      );

                      if (editandoRegistro?.id === registro.id) {
                        return (
                          <div key={registro.id} className="border rounded-md px-3 py-3 bg-blue-50 space-y-3">
                            <div className="grid gap-3 sm:grid-cols-2">
                              <div>
                                <Label className="text-xs">Pedreiro</Label>
                                <Select
                                  value={editandoRegistro.pedreiroId}
                                  onValueChange={(value) => setEditandoRegistro((prev) => prev ? { ...prev, pedreiroId: value } : prev)}
                                >
                                  <SelectTrigger>
                                    <SelectValue placeholder="Selecione" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {pedreirosDisponiveisEdicao.map((p) => (
                                      <SelectItem key={p.id} value={p.id}>
                                        {p.nome}{!p.ativo ? ' (inativo)' : ''}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>

                              <div>
                                <Label className="text-xs">Serviço</Label>
                                <Select
                                  value={editandoRegistro.tarefaId}
                                  onValueChange={(value) => setEditandoRegistro((prev) => prev ? { ...prev, tarefaId: value } : prev)}
                                  disabled={editandoRegistro.faltou}
                                >
                                  <SelectTrigger>
                                    <SelectValue placeholder="Selecione" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {tarefasAlfabeticas.map((t) => (
                                      <SelectItem key={t.id} value={t.id}>{t.nome}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>

                              <div className="sm:col-span-2 flex items-center gap-2 rounded-md border p-2 bg-muted/30">
                                <input
                                  id={`edit-faltou-${registro.id}`}
                                  type="checkbox"
                                  checked={editandoRegistro.faltou}
                                  onChange={(e) =>
                                    setEditandoRegistro((prev) =>
                                      prev ? { ...prev, faltou: e.target.checked } : prev
                                    )
                                  }
                                  className="h-4 w-4"
                                />
                                <Label htmlFor={`edit-faltou-${registro.id}`} className="cursor-pointer text-xs">
                                  Falta
                                </Label>
                              </div>

                              {!editandoRegistro.faltou && (
                                <>
                                  <div>
                                    <Label className="text-xs">Quantidade</Label>
                                    <Input
                                      type="text"
                                      inputMode="text"
                                      value={editandoRegistro.quantidade}
                                      onChange={(e) => setEditandoRegistro((prev) => prev ? { ...prev, quantidade: e.target.value } : prev)}
                                      onBlur={handleResolverFormulaQuantidadeEdicao}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          handleResolverFormulaQuantidadeEdicao();
                                        }
                                      }}
                                      placeholder="Ex.: 12,5 ou =2,3*6*2+8,6*2*5"
                                    />
                                  </div>

                                  <div>
                                    <Label className="text-xs">Pavimento</Label>
                                    <Input
                                      value={editandoRegistro.pavimento}
                                      onChange={(e) => setEditandoRegistro((prev) => prev ? { ...prev, pavimento: e.target.value } : prev)}
                                    />
                                  </div>
                                </>
                              )}

                              <div className="sm:col-span-2">
                                <Label className="text-xs">{editandoRegistro.faltou ? 'Motivo da falta (opcional)' : 'Observação'}</Label>
                                <Input
                                  value={editandoRegistro.observacao}
                                  onChange={(e) => setEditandoRegistro((prev) => prev ? { ...prev, observacao: e.target.value } : prev)}
                                  placeholder={editandoRegistro.faltou ? 'Ex.: Atestado médico' : 'Descreva o serviço executado'}
                                />
                              </div>
                            </div>

                            <div className="flex justify-end gap-2">
                              <Button variant="outline" size="sm" onClick={() => setEditandoRegistro(null)}>
                                Cancelar
                              </Button>
                              <Button size="sm" onClick={handleSalvarEdicaoRegistro}>
                                <Check className="h-4 w-4 mr-1" />
                                Salvar
                              </Button>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div key={registro.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border rounded-md px-3 py-2">
                          <div className="min-w-0">
                            {isRegistroFalta(registro) ? (
                              <>
                                <p className="font-medium break-words">{pedreiro?.nome || 'Pedreiro removido'} - Faltou</p>
                                <p className="text-sm text-muted-foreground break-words">
                                  Motivo: {getMotivoFalta(registro) || '-'}
                                </p>
                              </>
                            ) : (
                              <>
                            <p className="font-medium break-words">{pedreiro?.nome || 'Pedreiro removido'} - {tarefa?.nome || 'Tarefa removida'}</p>
                            <p className="text-sm text-muted-foreground break-words">
                              Quantidade: {formatQuantidade(registro.quantidade)} | Pavimento: {registro.pavimento || '-'}
                            </p>
                            {registro.quantidadeFormula && (
                              <p className="text-xs text-muted-foreground break-all">Fórmula: {registro.quantidadeFormula}</p>
                            )}
                            {registro.observacao && (
                              <p className="text-xs text-muted-foreground break-words">Obs: {registro.observacao}</p>
                            )}
                              </>
                            )}
                          </div>
                          <div className="flex items-center gap-1 self-end sm:self-auto">
                            <Button variant="ghost" size="icon" onClick={() => handleIniciarEdicaoRegistro(registro)}>
                              <Pencil className="h-4 w-4 text-blue-500" />
                            </Button>
                            <Button variant="ghost" size="icon" onClick={() => handleExcluirRegistro(registro.id)}>
                              <Trash2 className="h-4 w-4 text-red-500" />
                            </Button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ProducaoObra;

