import type { Project } from 'typescript/sync'

declare global {
  function getTypeDisplayService(): Project
  function quickInfoAt(service: Project, rel: string, marker: string): string
}
