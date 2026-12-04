import { Controller, Get } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { DataSource } from 'typeorm'
import { Public } from '../auth/auth-context'

@ApiTags('System')
@Controller('health')
export class HealthController {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Wird vom Docker-Healthcheck und vom Reverse Proxy abgefragt.
   * Prueft die Datenbankverbindung mit, damit ein laufender Prozess ohne
   * Datenbank nicht als gesund gemeldet wird.
   */
  @Public()
  @Get()
  @ApiOperation({ summary: 'Betriebsbereitschaft samt Datenbankverbindung' })
  async check(): Promise<{ status: string; database: string; migrations: boolean }> {
    try {
      await this.dataSource.query('SELECT 1')
      // showMigrations() liefert true, wenn noch welche AUSSTEHEN.
      const pending = await this.dataSource.showMigrations()
      return { status: 'ok', database: 'up', migrations: !pending }
    } catch {
      return { status: 'degraded', database: 'down', migrations: false }
    }
  }
}
