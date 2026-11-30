import {
  IsNumber, Min, ValidateBy,
} from 'class-validator'

export interface LocaleValue {
  locale: string;
  value: string;
}

const isLocaleValue = (item: unknown): item is LocaleValue => typeof item === 'object' &&
  item !== null &&
  typeof (item as LocaleValue).locale === 'string' &&
  typeof (item as LocaleValue).value === 'string'

export const IsLocaleValueArray = () => ValidateBy({
  name: 'isLocaleValueArray',
  validator: {
    validate: (value: unknown) => Array.isArray(value) && value.every(isLocaleValue),
    defaultMessage: () => '$property must be an array of { locale: string, value: string }',
  },
})

export class PaginationDto {
  @IsNumber()
  @Min(1)
    pageNumber: number

  @IsNumber()
  @Min(1)
    pageSize: number

  constructor (dto: PaginationDto) {
    this.pageNumber = dto.pageNumber
    this.pageSize = dto.pageSize
  }
}
