output "public_ip" {
  value = aws_instance.writarc_api.public_ip
}

output "api_url" {
  value = "http://${aws_instance.writarc_api.public_ip}:4000"
}

output "health_url" {
  value = "http://${aws_instance.writarc_api.public_ip}:4000/v1/health/ready"
}

output "ssh_command" {
  value = "ssh ubuntu@${aws_instance.writarc_api.public_ip}"
}
