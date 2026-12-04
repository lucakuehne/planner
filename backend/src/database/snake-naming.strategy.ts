import { DefaultNamingStrategy, type NamingStrategyInterface, Table } from 'typeorm'

function snake(input: string): string {
  return input
    .replace(/([a-z\d])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
}

/**
 * snake_case fuer Tabellen, Spalten und Verknuepfungen.
 *
 * Bewusst selbst implementiert statt `typeorm-naming-strategies` zu
 * verwenden: es sind vierzig Zeilen, und die Alternative waere eine
 * Fremdabhaengigkeit auf eine interne TypeORM-Schnittstelle, die sich
 * zwischen Hauptversionen aendern kann.
 */
export class SnakeNamingStrategy extends DefaultNamingStrategy implements NamingStrategyInterface {
  override tableName(className: string, customName?: string): string {
    return customName ?? snake(className)
  }

  override columnName(
    propertyName: string,
    customName: string | undefined,
    embeddedPrefixes: string[],
  ): string {
    const prefix = embeddedPrefixes.map(snake).join('_')
    const name = customName ?? snake(propertyName)
    return prefix ? `${prefix}_${name}` : name
  }

  override relationName(propertyName: string): string {
    return snake(propertyName)
  }

  override joinColumnName(relationName: string, referencedColumnName: string): string {
    return snake(`${relationName}_${referencedColumnName}`)
  }

  override joinTableName(
    firstTableName: string,
    secondTableName: string,
    firstPropertyName: string,
  ): string {
    return snake(`${firstTableName}_${firstPropertyName.replace(/\./gi, '_')}_${secondTableName}`)
  }

  override joinTableColumnName(
    tableName: string,
    propertyName: string,
    columnName?: string,
  ): string {
    return snake(`${tableName}_${columnName ?? propertyName}`)
  }

  classTableInheritanceParentColumnName(
    parentTableName: unknown,
    parentTableIdPropertyName: unknown,
  ): string {
    return snake(`${parentTableName as string}_${parentTableIdPropertyName as string}`)
  }

  eagerJoinRelationAlias(alias: string, propertyPath: string): string {
    return `${alias}__${propertyPath.replace('.', '_')}`
  }

  override primaryKeyName(tableOrName: Table | string, columnNames: string[]): string {
    const table = typeof tableOrName === 'string' ? tableOrName : tableOrName.name
    return `pk_${table}_${columnNames.join('_')}`
  }

  override indexName(tableOrName: Table | string, columnNames: string[]): string {
    const table = typeof tableOrName === 'string' ? tableOrName : tableOrName.name
    return `ix_${table}_${columnNames.join('_')}`
  }

  override uniqueConstraintName(tableOrName: Table | string, columnNames: string[]): string {
    const table = typeof tableOrName === 'string' ? tableOrName : tableOrName.name
    return `ux_${table}_${columnNames.join('_')}`
  }

  override foreignKeyName(tableOrName: Table | string, columnNames: string[]): string {
    const table = typeof tableOrName === 'string' ? tableOrName : tableOrName.name
    return `fk_${table}_${columnNames.join('_')}`
  }
}
