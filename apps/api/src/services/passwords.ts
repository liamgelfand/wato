import bcrypt from 'bcryptjs'

/** bcrypt wrapper. Hashes from the Next.js app (`$2a$/$2b$`) verify unchanged. */
export class Passwords {
  private dummy: string | null = null

  constructor(private readonly cost: number) {}

  hash(password: string): Promise<string> {
    return bcrypt.hash(password, this.cost)
  }

  /**
   * Always performs a bcrypt comparison, against a dummy hash when there is no stored hash, so a
   * missing account or a social-only account takes as long as a wrong password.
   */
  async verify(password: string, hash: string | null | undefined): Promise<boolean> {
    this.dummy ??= await bcrypt.hash('wato-timing-equalizer', this.cost)
    const ok = await bcrypt.compare(password, hash ?? this.dummy)
    return hash ? ok : false
  }

  /** True when the stored hash is cheaper than the current cost (legacy hashes use cost 10). */
  needsRehash(hash: string): boolean {
    try {
      return bcrypt.getRounds(hash) < this.cost
    } catch {
      return false
    }
  }
}
