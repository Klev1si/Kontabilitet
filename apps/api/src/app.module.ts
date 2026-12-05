import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { BusinessGuard } from './businesses/business-access';
import { BusinessesController } from './businesses/businesses.controller';
import { DbModule } from './db/db.module';
import { LedgerController } from './ledger/ledger.controller';
import { LedgerService } from './ledger/ledger.service';

@Module({
  imports: [DbModule, AuthModule],
  controllers: [BusinessesController, LedgerController],
  providers: [LedgerService, BusinessGuard],
})
export class AppModule {}
