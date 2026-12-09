import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AgendaModule } from './agenda/agenda.module';
import { AtendimentoModule } from './atendimento/atendimento.module';
import { AutomacoesModule } from './automacoes/automacoes.module';
import { AuditoriaModule } from './auditoria/auditoria.module';
import { AuthModule } from './auth/auth.module';
import { configuration } from './config/configuration';
import { validateEnv } from './config/env.validation';
import { ClinicaModule } from './clinica/clinica.module';
import { ConversasModule } from './conversas/conversas.module';
import { CriptoModule } from './cripto/cripto.module';
import { FilaModule } from './fila/fila.module';
import { HealthModule } from './health/health.module';
import { KanbanModule } from './kanban/kanban.module';
import { LgpdModule } from './lgpd/lgpd.module';
import { MetricasModule } from './metricas/metricas.module';
import { MidiaModule } from './midia/midia.module';
import { NotificacoesModule } from './notificacoes/notificacoes.module';
import { PrismaModule } from './prisma/prisma.module';
import { QueueModule } from './queue/queue.module';
import { RealtimeModule } from './realtime/realtime.module';
import { RecursosModule } from './recursos/recursos.module';
import { RespostasRapidasModule } from './respostas-rapidas/respostas-rapidas.module';
import { RoteiroModule } from './roteiro/roteiro.module';
import { AssistenteModule } from './assistente/assistente.module';
import { DivulgacaoModule } from './divulgacao/divulgacao.module';
import { PublicoModule } from './publico/publico.module';
import { RedisModule } from './redis/redis.module';
import { SystemModule } from './system/system.module';
import { PlataformaModule } from './plataforma/plataforma.module';
import { UnidadesModule } from './unidades/unidades.module';
import { TemplatesModule } from './templates/templates.module';
import { UsuariosModule } from './usuarios/usuarios.module';
import { WhatsappModule } from './whatsapp/whatsapp.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // Dentro do docker as variaveis vem do compose; fora dele, do .env da raiz.
      envFilePath: ['.env', '../../.env'],
      validate: validateEnv,
      load: [configuration],
    }),
    CriptoModule,
    PrismaModule,
    RecursosModule,
    RedisModule,
    RespostasRapidasModule,
    UnidadesModule,
    RoteiroModule,
    AssistenteModule,
    DivulgacaoModule,
    PublicoModule,
    AuthModule,
    AuditoriaModule,
    UsuariosModule,
    ClinicaModule,
    AtendimentoModule,
    FilaModule,
    ConversasModule,
    KanbanModule,
    AgendaModule,
    AutomacoesModule,
    TemplatesModule,
    MidiaModule,
    NotificacoesModule,
    MetricasModule,
    LgpdModule,
    RealtimeModule,
    QueueModule,
    WhatsappModule,
    HealthModule,
    SystemModule,
    PlataformaModule,
  ],
})
export class AppModule {}
