import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { TwoFactorService } from './two-factor.service';
import { RecoveryController } from './recovery.controller';
import { Mailer } from '../reminders/mailer';

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      useFactory: () => {
        const secret = process.env.JWT_SECRET;
        if (!secret || secret.length < 32) throw new Error('JWT_SECRET duhet të ketë të paktën 32 karaktere');
        return { secret };
      },
    }),
  ],
  controllers: [AuthController, RecoveryController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }, TwoFactorService, Mailer],
})
export class AuthModule {}
