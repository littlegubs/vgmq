import { Injectable } from '@nestjs/common'
import {
    ValidationArguments,
    ValidatorConstraint,
    ValidatorConstraintInterface,
} from 'class-validator'

import { UsersRepository } from './users.repository'

@ValidatorConstraint({ name: 'UserExists', async: true })
@Injectable()
export class UserExistsRule implements ValidatorConstraintInterface {
    constructor(private readonly usersRepository: UsersRepository) {}

    async validate(value: string, args: ValidationArguments): Promise<boolean> {
        const { property } = args
        if (property !== 'email' && property !== 'username') {
            return true
        }
        const exists = await this.usersRepository.existsByField(property, value)
        return !exists
    }

    defaultMessage(args: ValidationArguments): string {
        const { property } = args
        return `${property} already exists`
    }
}
