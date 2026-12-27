variable "cloudflare_api_token" {
  type        = string
  description = "Cloudflare API Token with Cloudflare Pages and DNS edit permissions"
  sensitive   = true
}

variable "cloudflare_account_id" {
  type        = string
  description = "Cloudflare Account ID"
}

variable "pages_project_name" {
  type        = string
  description = "Cloudflare Pages project name"
  default     = "bhashalibrary-ai"
}

variable "production_branch" {
  type        = string
  description = "Git production branch connected to Cloudflare Pages"
  default     = "main"
}

variable "github_owner" {
  type        = string
  description = "GitHub repository owner/org (optional when connecting Pages Git source)"
  default     = ""
}

variable "github_repo" {
  type        = string
  description = "GitHub repository name (optional when connecting Pages Git source)"
  default     = ""
}

variable "vite_api_base_url" {
  type        = string
  description = "Optional remote Express / Cloud Run backend origin (e.g. https://api.bhashalibrary.app)"
  default     = ""
}

variable "custom_domain" {
  type        = string
  description = "Optional custom domain attached to Cloudflare Pages"
  default     = ""
}
