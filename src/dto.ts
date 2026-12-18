import { Transform } from "class-transformer";
import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";
const trim = () =>
  Transform(({ value }) => (typeof value === "string" ? value.trim() : value));
const provided = () => ValidateIf((_obj, value) => value !== undefined);
export class LoginDto {
  @trim() @IsEmail() @MaxLength(254) email!: string;
  @IsString() @MinLength(10) @MaxLength(72) password!: string;
}
export class RegisterDto extends LoginDto {
  @trim()
  @IsString()
  @Matches(/^[^\x00]+$/)
  @MaxLength(80)
  displayName!: string;
  @provided() @IsString() @Matches(/^[^\x00]*$/) @MaxLength(160) bio?: string;
}
export class UpdateDto {
  @provided()
  @trim()
  @IsString()
  @Matches(/^[^\x00]+$/)
  @MaxLength(80)
  displayName?: string;
  @provided() @IsString() @Matches(/^[^\x00]*$/) @MaxLength(160) bio?: string;
}
