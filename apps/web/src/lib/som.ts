/**
 * Som de aviso (ETP13), sintetizado na hora pela Web Audio API.
 *
 * Nao existe arquivo de audio no repositorio de proposito: um mp3 seria um
 * binario versionado, uma requisicao a mais e um caminho que quebra se o asset
 * nao subir junto no deploy. Duas notas curtas por oscilador resolvem o mesmo
 * problema em bytes de codigo, e tocam mesmo com a clinica sem internet.
 */

type FabricaDeContexto = typeof AudioContext;

let contexto: AudioContext | null = null;

function fabrica(): FabricaDeContexto | null {
  if (typeof window === 'undefined') return null;

  const janela = window as Window & { webkitAudioContext?: FabricaDeContexto };

  return window.AudioContext ?? janela.webkitAudioContext ?? null;
}

function obterContexto(): AudioContext | null {
  const Contexto = fabrica();

  if (!Contexto) return null;

  contexto ??= new Contexto();

  return contexto;
}

/**
 * O navegador so deixa tocar audio depois de um gesto do usuario. Chamado no
 * clique do botao de som, isso destrava o contexto para os avisos seguintes,
 * que chegam por socket e nao tem gesto nenhum atras deles.
 */
export function destravarSom(): void {
  void obterContexto()?.resume();
}

/** Duas notas curtas, subindo — reconhecivel sem ser alarme. */
export async function tocarAviso(): Promise<void> {
  const ctx = obterContexto();

  if (!ctx) return;

  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => undefined);
  }

  const inicio = ctx.currentTime;

  nota(ctx, 880, inicio, 0.12);
  nota(ctx, 1174.66, inicio + 0.13, 0.18);
}

function nota(
  ctx: AudioContext,
  frequencia: number,
  em: number,
  duracao: number,
): void {
  const oscilador = ctx.createOscillator();
  const volume = ctx.createGain();

  oscilador.type = 'sine';
  oscilador.frequency.value = frequencia;

  // Envelope: subir e descer em rampa evita o estalo que um corte seco produz.
  volume.gain.setValueAtTime(0.0001, em);
  volume.gain.exponentialRampToValueAtTime(0.18, em + 0.01);
  volume.gain.exponentialRampToValueAtTime(0.0001, em + duracao);

  oscilador.connect(volume).connect(ctx.destination);
  oscilador.start(em);
  oscilador.stop(em + duracao + 0.02);
}

/** So para os testes: descarta o contexto entre casos. */
export function esquecerContexto(): void {
  contexto = null;
}
