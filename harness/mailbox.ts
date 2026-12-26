import { SMTPServer } from "smtp-server";
import { simpleParser } from "mailparser";
import type { AddressInfo } from "node:net";

export type Mail = { to: string; subject: string; text: string };

/** A mail server that keeps what the app sends instead of delivering it. */
export class Mailbox {
  readonly received: Mail[] = [];
  private waiting = new Set<() => void>();
  private readonly server = new SMTPServer({
    disabledCommands: ["AUTH", "STARTTLS"],
    disableReverseLookup: true,
    onData: (stream, session, done) => {
      simpleParser(stream).then(mail => {
        for (const { address } of session.envelope.rcptTo) {
          this.received.push({ to: address, subject: mail.subject ?? "", text: mail.text ?? "" });
        }
        done();
        for (const wake of this.waiting) wake();
      }, done);
    },
  });

  async start(): Promise<number> {
    this.server.on("error", () => {}); // a killed app drops its connection; that is not a test result
    await new Promise<void>(resolve => this.server.listen(0, "127.0.0.1", resolve));
    return (this.server.server.address() as AddressInfo).port;
  }

  stop(): Promise<void> {
    return new Promise(resolve => this.server.close(() => resolve()));
  }

  to(address: string): Mail[] {
    return this.received.filter(mail => mail.to === address);
  }

  /** The link in the only mail sent to this address; waits for the mail to arrive. */
  async linkFor(address: string, timeout = 15_000): Promise<URL> {
    const deadline = Date.now() + timeout;
    while (this.to(address).length === 0) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`No mail for ${address} within ${timeout} ms`);
      await new Promise<void>(resolve => {
        const wake = () => { clearTimeout(timer); this.waiting.delete(wake); resolve(); };
        const timer = setTimeout(wake, left);
        this.waiting.add(wake);
      });
    }
    const mails = this.to(address);
    if (mails.length > 1) throw new Error(`Expected one mail for ${address}, got ${mails.length}`);
    const link = mails[0].text.match(/https?:\/\/\S+/)?.[0];
    if (!link) throw new Error(`The mail for ${address} has no link:\n${mails[0].text}`);
    return new URL(link);
  }
}
