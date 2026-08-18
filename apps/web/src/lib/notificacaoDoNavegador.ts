/**
 * Notificacao do navegador (ETP13).
 *
 * A permissao nunca e pedida sozinha no carregamento: navegador moderno ignora
 * (ou penaliza) pedido sem gesto do usuario, e um popup de permissao logo apos o
 * login costuma ser negado por reflexo. Quem clica em "Ativar avisos" sabe o que
 * esta autorizando.
 */

export type PermissaoPush = 'indisponivel' | 'default' | 'granted' | 'denied';

function disponivel(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function permissaoAtual(): PermissaoPush {
  if (!disponivel()) return 'indisponivel';

  return Notification.permission as PermissaoPush;
}

export async function pedirPermissao(): Promise<PermissaoPush> {
  if (!disponivel()) return 'indisponivel';

  try {
    return (await Notification.requestPermission()) as PermissaoPush;
  } catch {
    return permissaoAtual();
  }
}

export function mostrarNotificacao(aviso: {
  titulo: string;
  corpo: string;
  tag: string;
}): void {
  if (permissaoAtual() !== 'granted') return;

  try {
    const notificacao = new Notification(aviso.titulo, {
      body: aviso.corpo,
      // A tag agrupa por conversa: a segunda mensagem do mesmo paciente
      // substitui a primeira em vez de empilhar dez avisos iguais.
      tag: aviso.tag,
      renotify: false,
    } as NotificationOptions);

    notificacao.onclick = () => {
      window.focus();
      notificacao.close();
    };
  } catch {
    // Navegador pode recusar a construcao (aba em background em alguns casos).
    // Um aviso perdido nao pode derrubar o painel.
  }
}
