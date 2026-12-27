terraform {
  required_version = ">= 1.6.0"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }
}

provider "cloudflare" {
  api_token = var.cloudflare_api_token
}

resource "cloudflare_pages_project" "bhasha_web" {
  account_id        = var.cloudflare_account_id
  name              = var.pages_project_name
  production_branch = var.production_branch

  build_config = {
    build_command   = "npm run build"
    destination_dir = "dist"
    root_dir        = ""
  }

  deployment_configs = {
    production = {
      env_vars = merge(
        {
          VITE_BASE_PATH = "/"
        },
        var.vite_api_base_url != "" ? {
          VITE_API_BASE_URL = var.vite_api_base_url
        } : {}
      )
    }
    preview = {
      env_vars = merge(
        {
          VITE_BASE_PATH = "/"
        },
        var.vite_api_base_url != "" ? {
          VITE_API_BASE_URL = var.vite_api_base_url
        } : {}
      )
    }
  }
}

resource "cloudflare_pages_domain" "custom_domain" {
  count        = var.custom_domain != "" ? 1 : 0
  account_id   = var.cloudflare_account_id
  project_name = cloudflare_pages_project.bhasha_web.name
  name         = var.custom_domain
}

output "pages_subdomain" {
  value       = cloudflare_pages_project.bhasha_web.subdomain
  description = "Provisioned Cloudflare Pages *.pages.dev hostname"
}
