import * as bcrypt from 'bcrypt'

export const PASSWORD_SALT_ROUNDS = 8

export function hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, PASSWORD_SALT_ROUNDS)
}

export function validatePassword(password: string, passwordHash: string | null): Promise<boolean> {
    if (!passwordHash) {
        return Promise.resolve(false)
    }
    return bcrypt.compare(password, passwordHash)
}
