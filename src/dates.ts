const TZ = 'Australia/Brisbane';

/** Today in Brisbane as YYYY-MM-DD. */
export const todayBrisbane = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());

/** YYYY-MM-DD -> DD/MM/YYYY */
export const fmtDate = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '');

/** SQLite UTC datetime -> DD/MM/YYYY h:mm am, Brisbane time. */
export const fmtDateTime = (s: string) =>
  new Intl.DateTimeFormat('en-AU', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    .format(new Date(s.replace(' ', 'T') + 'Z'));
