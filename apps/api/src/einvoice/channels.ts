/**
 * Kanalet e dërgimit të e-faturës. Sot: shkarkimi i XML-së dhe email-i (XML-ja bashkëngjitur me PDF-në).
 * Kur ATK të hapë shërbimin e e-faturës, shtohet zbatimi i kanalit "atk" këtu (adresa, certifikata,
 * formati i përgjigjes) dhe pjesa tjetër e programit (butonat, historiku) mbetet e njëjtë.
 */
export type ChannelKey = 'download' | 'email' | 'atk';

export type ChannelStatus = { key: ChannelKey; label: string; available: boolean; note: string };

export interface EInvoiceChannel {
  readonly key: ChannelKey;
  status(): ChannelStatus;
  /** Dërgon XML-në; kthen referencën e marrësit (p.sh. numri i regjistrimit te ATK). */
  submit?(xml: string, meta: { businessNui: string | null; number: string }): Promise<{ reference: string }>;
}

export class DownloadChannel implements EInvoiceChannel {
  readonly key = 'download' as const;
  status(): ChannelStatus {
    return { key: this.key, label: 'Shkarko XML', available: true, note: 'UBL 2.1 sipas EN 16931: e lexojnë sistemet e kontabilitetit dhe e-faturës në BE dhe rajon' };
  }
}

export class EmailChannel implements EInvoiceChannel {
  readonly key = 'email' as const;
  status(): ChannelStatus {
    return { key: this.key, label: 'Me email', available: true, note: 'XML-ja bashkëngjitet me PDF-në kur fatura dërgohet me email' };
  }
}

/** ATK: ende pa shërbim publik për e-faturën. Aktivizohet me ATK_EINVOICE_URL kur të publikohet specifikimi. */
export class AtkChannel implements EInvoiceChannel {
  readonly key = 'atk' as const;
  status(): ChannelStatus {
    const url = process.env.ATK_EINVOICE_URL;
    return url
      ? { key: this.key, label: 'ATK', available: false, note: 'Adresa e ATK është vendosur, por formati i dërgimit nuk është publikuar ende' }
      : { key: this.key, label: 'ATK', available: false, note: 'ATK nuk e ka hapur ende dërgimin e e-faturave; kur ta hapë, aktivizohet këtu' };
  }
  async submit(): Promise<{ reference: string }> {
    throw new Error('Dërgimi i e-faturës te ATK nuk është ende i mundur');
  }
}

export const CHANNELS: EInvoiceChannel[] = [new DownloadChannel(), new EmailChannel(), new AtkChannel()];
