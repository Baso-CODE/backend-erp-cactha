import { Allow, IsString, MaxLength, MinLength } from "class-validator";

export class UpdateTaskCommentDTO {
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  comment!: string;

  @Allow()
  mentions?: unknown;

  @Allow()
  expectedUpdatedAt?: unknown;
}
