export interface OutboundEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** e.g. List-Unsubscribe */
  headers?: Record<string, string>;
  category: 'transactional' | 'reminder' | 'campaign';
}

export interface EmailTransport {
  send(msg: OutboundEmail): Promise<{ providerMessageId: string }>;
}

export type RenderedEmail = { subject: string; html: string; text: string };

/** Site details every template needs. */
export type EmailContext = {
  siteName: string;
  /** Web app origin, without a trailing slash; links in emails point here, never at the API. */
  webOrigin: string;
  /** Absolute URL of the logo (in the `media` container); omitted when no media host is configured. */
  logoUrl?: string | null;
};
