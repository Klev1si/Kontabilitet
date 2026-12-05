import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { BusinessGuard } from './businesses/business-access';
import { BusinessesController } from './businesses/businesses.controller';
import { CustomsController } from './customs/customs.controller';
import { CustomsService } from './customs/customs.service';
import { DbModule } from './db/db.module';
import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesService } from './invoices/invoices.service';
import { LedgerController } from './ledger/ledger.controller';
import { LedgerService } from './ledger/ledger.service';
import { VatController } from './vat/vat.controller';
import { VatService } from './vat/vat.service';

@Module({
  imports: [DbModule, AuthModule],
  controllers: [BusinessesController, LedgerController, InvoicesController, CustomsController, VatController],
  providers: [LedgerService, InvoicesService, CustomsService, VatService, BusinessGuard],
})
export class AppModule {}
