import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { BusinessGuard } from './businesses/business-access';
import { BusinessesController } from './businesses/businesses.controller';
import { DbModule } from './db/db.module';
import { FISCAL_PROVIDER, fiscalProviderFromEnv } from './fiscal/fiscal-provider';
import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesService } from './invoices/invoices.service';
import { LedgerController } from './ledger/ledger.controller';
import { LedgerService } from './ledger/ledger.service';

@Module({
  imports: [DbModule, AuthModule],
  controllers: [BusinessesController, LedgerController, InvoicesController],
  providers: [
    LedgerService,
    InvoicesService,
    BusinessGuard,
    { provide: FISCAL_PROVIDER, useFactory: () => fiscalProviderFromEnv() },
  ],
})
export class AppModule {}
