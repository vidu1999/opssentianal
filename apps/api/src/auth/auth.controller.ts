import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  ChangePasswordSchema,
  ForgotPasswordSchema,
  LoginSchema,
  RefreshTokenSchema,
  RegisterSchema,
  ResetPasswordSchema,
  UpdateProfileSchema,
} from '@opssentinel/api-contracts';
import { AuthService } from './auth.service';
import { validateWithZod } from '../common/zod.pipe';
import {
  AuthAndTenantGuard,
  CurrentUser,
  parseCookieHeader,
  type AuthenticatedPrincipal,
} from '../common/auth.context';

@Controller('api/v1')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private setAuthCookies(res: Response, accessToken: string, refreshToken: string) {
    const secureFlag = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.setHeader('Set-Cookie', [
      `ops_access_token=${encodeURIComponent(accessToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=1800${secureFlag}`,
      `ops_refresh_token=${encodeURIComponent(refreshToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secureFlag}`,
    ]);
  }

  private clearAuthCookies(res: Response) {
    res.setHeader('Set-Cookie', [
      'ops_access_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
      'ops_refresh_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
    ]);
  }

  private getClientMeta(req: Request) {
    return {
      ipAddress:
        (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
        req.socket?.remoteAddress ||
        '127.0.0.1',
      userAgent: (req.headers['user-agent'] as string) || 'unknown',
    };
  }

  @Post('auth/register')
  async register(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const dto = validateWithZod(RegisterSchema, body);
    const result = await this.authService.register(dto, this.getClientMeta(req));
    this.setAuthCookies(res, result.accessToken, result.refreshToken);
    return result;
  }

  @Post('auth/login')
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const dto = validateWithZod(LoginSchema, body);
    const result = await this.authService.login(dto, this.getClientMeta(req));
    this.setAuthCookies(res, result.accessToken, result.refreshToken);
    return result;
  }

  @Post('auth/refresh')
  @HttpCode(200)
  async refresh(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const dto = validateWithZod(RefreshTokenSchema, body || {});
    const cookies = parseCookieHeader(req.headers.cookie);
    const rawRefresh = dto.refreshToken || cookies['ops_refresh_token'];
    const result = await this.authService.rotateRefreshToken(rawRefresh, this.getClientMeta(req));
    this.setAuthCookies(res, result.accessToken, result.refreshToken);
    return result;
  }

  @Post('auth/logout')
  @HttpCode(200)
  @UseGuards(AuthAndTenantGuard)
  async logout(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.clearAuthCookies(res);
    return this.authService.logout(user);
  }

  @Post('auth/forgot-password')
  @HttpCode(200)
  async forgotPassword(@Body() body: unknown) {
    const dto = validateWithZod(ForgotPasswordSchema, body);
    return this.authService.requestPasswordReset(dto.email);
  }

  @Post('auth/reset-password')
  @HttpCode(200)
  async resetPassword(@Body() body: unknown) {
    const dto = validateWithZod(ResetPasswordSchema, body);
    return this.authService.resetPassword(dto.token, dto.newPassword);
  }

  @Get('auth/me')
  @UseGuards(AuthAndTenantGuard)
  async me(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.authService.getMe(user);
  }

  @Patch('profile')
  @UseGuards(AuthAndTenantGuard)
  async updateProfile(@CurrentUser() user: AuthenticatedPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(UpdateProfileSchema, body);
    return this.authService.updateProfile(user, dto);
  }

  @Post('profile/change-password')
  @HttpCode(200)
  @UseGuards(AuthAndTenantGuard)
  async changePassword(@CurrentUser() user: AuthenticatedPrincipal, @Body() body: unknown) {
    const dto = validateWithZod(ChangePasswordSchema, body);
    return this.authService.changePassword(user, dto.currentPassword, dto.newPassword);
  }

  @Get('profile/sessions')
  @UseGuards(AuthAndTenantGuard)
  async listSessions(@CurrentUser() user: AuthenticatedPrincipal) {
    const items = await this.authService.listSessions(user);
    return { items };
  }

  @Delete('profile/sessions/:sessionId')
  @UseGuards(AuthAndTenantGuard)
  async revokeSession(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Param('sessionId') sessionId: string,
  ) {
    return this.authService.revokeSession(user, sessionId);
  }

  @Post('profile/sessions/revoke-others')
  @HttpCode(200)
  @UseGuards(AuthAndTenantGuard)
  async revokeOthers(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.authService.revokeOtherSessions(user);
  }
}
