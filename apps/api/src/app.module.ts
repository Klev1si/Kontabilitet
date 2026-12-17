import { Module } from '@nestjs/common';
import { BankController } from './bank/bank.controller';
import { BankService } from './bank/bank.service';
import { AuthModule } from './auth/auth.module';
import { BusinessGuard } from './businesses/business-access';
import { BusinessesController } from './businesses/businesses.controller';
import { DbModule } from './db/db.module';
import { FISCAL_PROVIDER, fiscalProviderFromEnv } from './fiscal/fiscal-provider';
import { FiscalController } from './fiscal/fiscal.controller';
import { FiscalService } from './fiscal/fiscal.service';
import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesService } from './invoices/invoices.service';
import { LedgerController } from './ledger/ledger.controller';
import { LedgerService } from './ledger/ledger.service';
import { OwnerTaxController } from './owner-tax/owner-tax.controller';
import { OwnerTaxService } from './owner-tax/owner-tax.service';
import { PaymentsController } from './payments/payments.controller';
import { PaymentsService } from './payments/payments.service';
import { PayrollController } from './payroll/payroll.controller';
import { PayrollService } from './payroll/payroll.service';
import { ReportsController } from './reports/reports.controller';
import { ReportsService } from './reports/reports.service';
import { StockController } from './stock/stock.controller';
import { StockService } from './stock/stock.service';

@Module({
  imports: [DbModule, AuthModule],
  controllers: [BusinessesController, LedgerController, InvoicesController, PaymentsController, ReportsController, FiscalController, StockController, PayrollController, BankController, OwnerTaxController],
  providers: [
    LedgerService,
    InvoicesService,
    FiscalService,
    PaymentsService,
    ReportsService,
    StockService,
    PayrollService,
    BankService,
    OwnerTaxService,
    BusinessGuard,
    { provide: FISCAL_PROVIDER, useFactory: () => fiscalProviderFromEnv() },
  ],
})
export class AppModule {}
