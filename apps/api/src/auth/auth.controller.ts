import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { AlterarSenhaDto, LoginDto, RefreshDto } from './auth.dto';
import { Sessao, UsuarioAutenticado, UsuarioPublico } from './auth.types';
import { Public, UsuarioAtual } from './decorators';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto): Promise<Sessao> {
    return this.auth.login(dto.email, dto.senha);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() dto: RefreshDto): Promise<Sessao> {
    return this.auth.renovar(dto.refreshToken);
  }

  /** Publico de proposito: deslogar deve funcionar com o access token expirado. */
  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@Body() dto: RefreshDto): Promise<void> {
    return this.auth.logout(dto.refreshToken);
  }

  @Get('me')
  perfil(@UsuarioAtual() usuario: UsuarioAutenticado): Promise<UsuarioPublico> {
    return this.auth.perfil(usuario.id);
  }

  @Post('senha')
  @HttpCode(HttpStatus.NO_CONTENT)
  alterarSenha(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: AlterarSenhaDto,
  ): Promise<void> {
    return this.auth.alterarSenha(usuario.id, dto.senhaAtual, dto.novaSenha);
  }
}
