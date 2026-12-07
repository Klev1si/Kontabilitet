import { DeclarationsController } from './declarations/declarations.controller';
import { DeclarationsService } from './declarations/declarations.service';
import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { BankController } from './bank/bank.controller';
import { BankService } from './bank/bank.service';
import { CashController } from './cash/cash.controller';
import { CashService } from './cash/cash.service';
import { BusinessGuard } from './businesses/business-access';
import { DashboardController } from './dashboard/dashboard.controller';
import { DashboardService } from './dashboard/dashboard.service';
import { Mailer } from './reminders/mailer';
import { InvitationsController, MembersController } from './members/members.controller';
import { MembersService } from './members/members.service';
import { NotificationsController, RemindersController } from './reminders/reminders.controller';
import { RemindersScheduler } from './reminders/reminders.scheduler';
import { RemindersService } from './reminders/reminders.service';
import { BusinessesController } from './businesses/businesses.controller';
import { CustomsController } from './customs/customs.controller';
import { CustomsService } from './customs/customs.service';
import { DbModule } from './db/db.module';
import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesService } from './invoices/invoices.service';
import { CreditNotesController } from './invoices/credit-notes.controller';
import { CreditNotesService } from './invoices/credit-notes.service';
import { LedgerController } from './ledger/ledger.controller';
import { LedgerService } from './ledger/ledger.service';
import { OpeningController } from './opening/opening.controller';
import { OpeningService } from './opening/opening.service';
import { ReportsController } from './reports/reports.controller';
import { ReportsService } from './reports/reports.service';
import { YearsController } from './years/years.controller';
import { YearsService } from './years/years.service';
import { AtkClient } from './fiscal/atk-client';
import { FiscalController } from './fiscal/fiscal.controller';
import { FiscalScheduler } from './fiscal/fiscal.scheduler';
import { FiscalKeyStore } from './fiscal/key-store';
import { FiscalService } from './fiscal/fiscal.service';
import { FiscalBackupController } from './fiscal/fiscal-backup.controller';
import { FiscalBackupService } from './fiscal/fiscal-backup.service';
import { FiscalOfflineController } from './fiscal/fiscal-offline.controller';
import { FiscalOfflineService } from './fiscal/fiscal-offline.service';
import { InventoryController } from './inventory/inventory.controller';
import { InventoryService } from './inventory/inventory.service';
import { AssetsController } from './assets/assets.controller';
import { ExportsController } from './exports/exports.controller';
import { ExportsService } from './exports/exports.service';
import { AssetsService } from './assets/assets.service';
import { PayrollController } from './payroll/payroll.controller';
import { PayrollService } from './payroll/payroll.service';
import { VatController } from './vat/vat.controller';
import { AnnualReturnController } from './annual-return/annual-return.controller';
import { AnnualReturnService } from './annual-return/annual-return.service';
import { PrepaymentsController } from './prepayments/prepayments.controller';
import { PrepaymentsService } from './prepayments/prepayments.service';
import { WithholdingController } from './withholding/withholding.controller';
import { WithholdingService } from './withholding/withholding.service';
import { VatService } from './vat/vat.service';
import { AuditController, LoginsController } from './audit/audit.controller';
import { AuditService } from './audit/audit.service';
import { AttachmentsController } from './attachments/attachments.controller';
import { AttachmentsService } from './attachments/attachments.service';
import { AttachmentStorage } from './attachments/storage';
import { CashShiftsService } from './cash/cash-shifts.service';
import { InvoiceDocumentsController } from './invoices/invoice-documents.controller';
import { InvoiceDocumentsService } from './invoices/invoice-documents.service';
import { CreditNoteDocumentsController } from './invoices/credit-note-documents.controller';
import { CreditNoteDocumentsService } from './invoices/credit-note-documents.service';
import { BusinessCalendarController, CalendarController } from './calendar/calendar.controller';
import { CalendarService } from './calendar/calendar.service';
import { PortalController } from './portal/portal.controller';
import { PortalService } from './portal/portal.service';

@Module({
  imports: [DbModule, AuthModule],
  controllers: [BusinessesController, LedgerController, InvoicesController, CreditNotesController, CustomsController, BankController, VatController, OpeningController, CashController, ReportsController, YearsController, FiscalController, PayrollController, InventoryController, DashboardController, RemindersController, NotificationsController, MembersController, InvitationsController, AssetsController, ExportsController, WithholdingController, PrepaymentsController, AnnualReturnController, FiscalBackupController, FiscalOfflineController, DeclarationsController, AuditController, LoginsController, AttachmentsController, InvoiceDocumentsController, CreditNoteDocumentsController, PortalController, BusinessCalendarController, CalendarController],
  providers: [LedgerService, InvoicesService, CreditNotesService, CustomsService, BankService, VatService, OpeningService, CashService, ReportsService, YearsService, FiscalService, FiscalScheduler, { provide: FiscalKeyStore, useFactory: () => new FiscalKeyStore() }, AtkClient, PayrollService, InventoryService, DashboardService, Mailer, RemindersService, RemindersScheduler, MembersService, AssetsService, ExportsService, WithholdingService, PrepaymentsService, AnnualReturnService, FiscalBackupService, FiscalOfflineService, DeclarationsService, AuditService, AttachmentsService, AttachmentStorage, CashShiftsService, InvoiceDocumentsService, CreditNoteDocumentsService, PortalService, CalendarService, BusinessGuard],
})
export class AppModule {}
