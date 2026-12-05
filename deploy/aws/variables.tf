variable "aws_region" {
  type        = string
  default     = "ap-southeast-1"
  description = "AWS region (matches Neon ap-southeast-1 for low DB latency)"
}

variable "name_prefix" {
  type    = string
  default = "writarc"
}

variable "instance_type" {
  type        = string
  default     = "t3.micro"
  description = "AWS Free Tier eligible instance type (t3.micro or t2.micro)"
}

variable "disk_size_gb" {
  type    = number
  default = 20
}

variable "ssh_cidr" {
  type        = string
  default     = "0.0.0.0/0"
  description = "Restrict to your IP/32 in production"
}

variable "ssh_public_key" {
  type    = string
  default = ""
}

variable "api_image" {
  type    = string
  default = "ghcr.io/vishal-770/writarc-api:latest"
}

variable "api_env_content" {
  type        = string
  sensitive   = true
  description = "Full .env content for the Writarc API container"
}
