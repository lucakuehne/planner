import { Module } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { TypeOrmModule } from '@nestjs/typeorm'
import { User } from '../users/user.entity'
import { WorkspaceMember } from '../users/workspace-member.entity'
import { WorkspaceBootstrapService } from '../workspaces/workspace-bootstrap.service'
import { Workspace } from '../workspaces/workspace.entity'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { Invitation } from './invitation.entity'
import { LoginThrottle } from './login-throttle'
import { RefreshToken } from './refresh-token.entity'
import { TokenService } from './token.service'

@Module({
  imports: [
    // Die Geheimnisse werden pro Aufruf mitgegeben, damit der TokenService
    // die einzige Stelle bleibt, die sie kennt.
    JwtModule.register({}),
    TypeOrmModule.forFeature([User, Workspace, WorkspaceMember, RefreshToken, Invitation]),
  ],
  controllers: [AuthController],
  providers: [AuthService, TokenService, WorkspaceBootstrapService, LoginThrottle],
  exports: [AuthService, TokenService, WorkspaceBootstrapService],
})
export class AuthModule {}
