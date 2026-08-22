import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { DoisFatoresService } from './dois-fatores.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { LimiteDeTentativasGuard } from './limite-tentativas.guard';
import { RolesGuard } from './roles.guard';
import { TentativasDeLoginService } from './tentativas.service';
import { TokenService } from './token.service';

@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [
    AuthService,
    TokenService,
    DoisFatoresService,
    TentativasDeLoginService,
    // Guard de rota, nao global: so as duas etapas do login sao limitadas
    // (Fase 14.5). Ele precisa estar no modulo para receber suas dependencias.
    LimiteDeTentativasGuard,
    // A ordem importa: o RolesGuard depende do usuario resolvido pelo JwtAuthGuard.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [
    AuthService,
    TokenService,
    DoisFatoresService,
    TentativasDeLoginService,
  ],
})
export class AuthModule {}
