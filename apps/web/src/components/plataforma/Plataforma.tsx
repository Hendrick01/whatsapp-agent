import { useCallback, useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type {
  EmpresaCriada,
  EmpresaDaPlataforma,
  ModeloDoRoteiro,
} from '../../types';
import { UsoECusto } from './UsoECusto';
import { ImportacaoDaEmpresa } from './ImportacaoDaEmpresa';
import { WhatsappDaEmpresa } from './WhatsappDaEmpresa';

const ROTULO_DO_MODELO: Record<ModeloDoRoteiro, string> = {
  GERAL: 'Geral (qualquer ramo)',
  ODONTOLOGIA: 'Odontologia',
};

const formatarData = (iso: string) =>
  new Date(iso).toLocaleDateString('pt-BR', { dateStyle: 'short' });

/** O mesmo endereco que a API gera do nome, para mostrar antes de criar. */
export function enderecoDoNome(nome: string): string {
  return nome
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

const VAZIO = {
  nome: '',
  slug: '',
  modeloDoRoteiro: 'GERAL' as ModeloDoRoteiro,
  adminNome: '',
  adminEmail: '',
};

/**
 * Area Plataforma (Lote 8), so do operador: as empresas que usam o sistema e
 * o cadastro de uma nova, ja com o primeiro admin. A senha provisoria aparece
 * uma vez so; o admin e obrigado a troca-la no primeiro acesso.
 *
 * `clinicaDoOperador` esconde o Desativar da empresa da propria conta: a API
 * recusa do mesmo jeito, para o operador nao se trancar fora.
 */
export function Plataforma({
  clinicaDoOperador,
}: {
  clinicaDoOperador?: string;
} = {}) {
  const [empresas, setEmpresas] = useState<EmpresaDaPlataforma[]>([]);
  const [form, setForm] = useState(VAZIO);
  const [criada, setCriada] = useState<EmpresaCriada | null>(null);
  const [selecionada, setSelecionada] = useState<EmpresaDaPlataforma | null>(
    null,
  );
  // Lote 10: importacao de outra plataforma.
  const [importando, setImportando] = useState<EmpresaDaPlataforma | null>(
    null,
  );
  const [erro, setErro] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [erroDaLista, setErroDaLista] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setEmpresas(await api.listarEmpresas());
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao carregar');
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const campo =
    (nome: keyof typeof VAZIO) =>
    (evento: { target: { value: string } }) =>
      setForm((atual) => ({ ...atual, [nome]: evento.target.value }));

  const podeCriar =
    form.nome.trim().length >= 2 &&
    form.adminNome.trim().length >= 2 &&
    form.adminEmail.includes('@');

  const trocarSituacao = async (empresa: EmpresaDaPlataforma, ativa: boolean) => {
    setErroDaLista(null);
    setOcupado(true);

    try {
      const atualizada = await api.alterarSituacaoDaEmpresa(empresa.id, ativa);

      setEmpresas((lista) =>
        lista.map((e) => (e.id === atualizada.id ? atualizada : e)),
      );
      setConfirmando(null);
    } catch (causa) {
      setErroDaLista(
        causa instanceof ApiError ? causa.message : 'Falha ao alterar a empresa',
      );
    } finally {
      setOcupado(false);
    }
  };

  const criar = async () => {
    setErro(null);
    setOcupado(true);

    try {
      const resultado = await api.criarEmpresa({
        nome: form.nome.trim(),
        ...(form.slug.trim() ? { slug: form.slug.trim() } : {}),
        modeloDoRoteiro: form.modeloDoRoteiro,
        adminNome: form.adminNome.trim(),
        adminEmail: form.adminEmail.trim(),
      });

      setCriada(resultado);
      setForm(VAZIO);
      await carregar();
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao criar');
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div className="container">
      <section className="card">
        <h2>Empresas</h2>
        <p className="subtitle">
          Todas as empresas desta instalação. Cada uma atende pelo próprio
          número do WhatsApp e só enxerga os próprios dados.
        </p>

        {empresas.length === 0 ? (
          <p className="vazio">Nenhuma empresa cadastrada.</p>
        ) : (
          <div className="tabela-rolagem">
            <table className="tabela">
              <thead>
                <tr>
                  <th>Empresa</th>
                  <th>Endereço</th>
                  <th>Roteiro</th>
                  <th>WhatsApp</th>
                  <th>Usuários ativos</th>
                  <th>Desde</th>
                  <th>Situação</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {empresas.map((empresa) => (
                  <tr key={empresa.id}>
                    <td>{empresa.nome}</td>
                    <td>{empresa.slug}</td>
                    <td>{ROTULO_DO_MODELO[empresa.modeloDoRoteiro]}</td>
                    <td>
                      {empresa.whatsapp.phoneNumberId
                        ? `Ligado (${empresa.whatsapp.phoneNumberId})`
                        : 'Não ligado'}
                      {empresa.ladoALadoDesde && ' · lado a lado'}
                    </td>
                    <td>{empresa.usuariosAtivos}</td>
                    <td>{formatarData(empresa.criadoEm)}</td>
                    <td>{empresa.ativa ? 'Ativa' : 'Desativada'}</td>
                    <td>
                      <button
                        className="secundario"
                        aria-label={`WhatsApp de ${empresa.nome}`}
                        onClick={() => setSelecionada(empresa)}
                      >
                        WhatsApp
                      </button>{' '}
                      <button
                        className="secundario"
                        aria-label={`Importar para ${empresa.nome}`}
                        onClick={() => setImportando(empresa)}
                      >
                        Importar
                      </button>{' '}
                      {!empresa.ativa ? (
                        <button
                          className="secundario"
                          aria-label={`Reativar ${empresa.nome}`}
                          disabled={ocupado}
                          onClick={() => void trocarSituacao(empresa, true)}
                        >
                          Reativar
                        </button>
                      ) : confirmando === empresa.id ? (
                        <>
                          <button
                            className="perigo"
                            aria-label={`Confirmar: desativar ${empresa.nome}`}
                            disabled={ocupado}
                            onClick={() => void trocarSituacao(empresa, false)}
                          >
                            Confirmar
                          </button>{' '}
                          <button
                            className="secundario"
                            onClick={() => setConfirmando(null)}
                          >
                            Cancelar
                          </button>
                        </>
                      ) : (
                        empresa.id !== clinicaDoOperador && (
                          <button
                            className="secundario"
                            aria-label={`Desativar ${empresa.nome}`}
                            onClick={() => setConfirmando(empresa.id)}
                          >
                            Desativar
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {confirmando && (
          <p className="concessao">
            Desativada, a empresa não entra no painel (quem já está dentro sai
            em até 15 minutos), as mensagens que chegarem são descartadas e
            nada sai pelo WhatsApp dela, nem as automações. Nada é apagado:
            reativar devolve tudo como estava.
          </p>
        )}
        {erroDaLista && <p className="erro">{erroDaLista}</p>}
      </section>

      {selecionada && (
        <WhatsappDaEmpresa
          key={selecionada.id}
          empresa={selecionada}
          aoSalvar={(atualizada) => {
            setSelecionada(atualizada);
            setEmpresas((lista) =>
              lista.map((e) => (e.id === atualizada.id ? atualizada : e)),
            );
          }}
          aoFechar={() => setSelecionada(null)}
        />
      )}

      {importando && (
        <ImportacaoDaEmpresa
          key={importando.id}
          empresa={importando}
          aoFechar={() => setImportando(null)}
        />
      )}

      <UsoECusto />

      <section className="card">
        <h2>Nova empresa</h2>
        <p className="subtitle">
          Cria a empresa com o horário, as etiquetas e os modelos de mensagem
          padrão, e o primeiro administrador dela.
        </p>

        <label htmlFor="empresa-nome">Nome da empresa</label>
        <input
          id="empresa-nome"
          type="text"
          value={form.nome}
          onChange={campo('nome')}
          placeholder="Padaria São João"
        />

        <label htmlFor="empresa-slug">Endereço (opcional)</label>
        <input
          id="empresa-slug"
          type="text"
          value={form.slug}
          onChange={campo('slug')}
          placeholder={enderecoDoNome(form.nome) || 'padaria-sao-joao'}
        />

        <label htmlFor="empresa-modelo">Roteiro padrão do bot</label>
        <select
          id="empresa-modelo"
          value={form.modeloDoRoteiro}
          onChange={campo('modeloDoRoteiro')}
        >
          {(Object.keys(ROTULO_DO_MODELO) as ModeloDoRoteiro[]).map((modelo) => (
            <option key={modelo} value={modelo}>
              {ROTULO_DO_MODELO[modelo]}
            </option>
          ))}
        </select>

        <label htmlFor="empresa-admin-nome">Nome do administrador</label>
        <input
          id="empresa-admin-nome"
          type="text"
          value={form.adminNome}
          onChange={campo('adminNome')}
        />

        <label htmlFor="empresa-admin-email">E-mail do administrador</label>
        <input
          id="empresa-admin-email"
          type="email"
          value={form.adminEmail}
          onChange={campo('adminEmail')}
        />

        <button onClick={() => void criar()} disabled={ocupado || !podeCriar}>
          Criar empresa
        </button>

        {erro && <p className="erro">{erro}</p>}

        {criada && (
          <div className="concessao">
            <p>
              <strong>{criada.empresa.nome} criada.</strong> A senha provisória
              aparece uma única vez — entregue por um canal seguro. No primeiro
              acesso o administrador precisa trocá-la.
            </p>
            <p>
              Usuário: <code>{criada.admin.email}</code>
              <br />
              Senha provisória: <code>{criada.admin.senhaProvisoria}</code>
            </p>
            <button className="secundario" onClick={() => setCriada(null)}>
              Já anotei
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
